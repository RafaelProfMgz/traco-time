import type { PoolClient } from "pg";
import { mascararPrecosDeServico } from "../domain/mascara-de-precos";
import type { CalculoVinculavel } from "../domain/revisao";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { anoCivil, dataCivil } from "./datas.sql";
import { inteiroJson } from "./inteiro-json";
import { politicaParaLeitor } from "../domain/politica-preco";
import { politicaDaEmpresa } from "./politica-preco-postgres";
import { documentosRevisados, itensRevisados } from "./itens-revisados.sql";

const autor = "(SELECT coalesce(u.nome, u.email) FROM usuario u WHERE u.id = o.criado_por)";
const campos = `o.id, o.codigo, o.titulo, o.status,
  CASE WHEN extract(microseconds FROM o.criado_em)::int % 1000000 = 0
    THEN to_char(o.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
    ELSE to_char(o.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  END || 'Z' AS criado_em,
  CASE WHEN $2 THEN o.total END AS total, ${autor} AS autor`;

const microssegundos = (coluna: string) => `((extract(epoch FROM ${coluna}) * 1000000)::bigint)::text`;

/**
 * Versão do rascunho: SHA-256 do instante da última alteração do orçamento e de cada item (id e instante). Muda ao
 * editar, incluir ou remover um item, sem expor preço. `null` quando o orçamento não existe nesta empresa.
 */
export async function versaoDoRascunho(client: PoolClient, empresa: string, orcamentoId: string) {
  const { rows: [linha] } = await client.query<{ versao: string }>(`
    SELECT encode(sha256(convert_to(${microssegundos("o.atualizado_em")} || ':' || coalesce((
      SELECT string_agg(i.id::text || '@' || ${microssegundos("i.atualizado_em")}, ',' ORDER BY i.id)
      FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id), ''), 'UTF8')), 'hex') AS versao
    FROM orcamento o WHERE o.empresa_id = $1 AND o.id = $2
  `, [empresa, orcamentoId]);
  return linha?.versao ?? null;
}

export async function planejamentoDoOrcamento(client: PoolClient, empresa: string, id: string) {
  const { rows: [planejamento] } = await client.query<{
    pedido_registro_id: string; geracao_id: string | null; calculo: CalculoVinculavel | null;
  }>(`
    SELECT p.pedido_registro_id, p.geracao_id, g.dados AS calculo
    FROM orcamento_planejamento p
    LEFT JOIN planejamento_geracao g USING (empresa_id, pedido_registro_id, geracao_id)
    WHERE p.empresa_id = $1 AND p.orcamento_id = $2
  `, [empresa, id]);
  return planejamento;
}

export class OrcamentosPostgres {
  constructor(
    private readonly client: PoolClient,
    private readonly empresa: string,
    private readonly projetos: boolean,
    private readonly precos: boolean,
    private readonly fornecedores: boolean,
  ) {}

  async listar(limite: number) {
    const { rows } = await this.client.query(`
      SELECT ${campos},
        (SELECT count(*)::int FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id) AS n_itens,
        (SELECT count(*)::int FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id
          AND i.custo_unitario IS NULL) AS itens_sem_custo,
        c.nome AS cliente
      FROM orcamento o LEFT JOIN cliente c ON c.id = o.cliente_id AND c.empresa_id = o.empresa_id
      WHERE o.empresa_id = $1 ORDER BY o.criado_em DESC, o.id DESC LIMIT $3
    `, [this.empresa, this.precos, limite]);
    return { orcamentos: rows, pode_ver_precos: this.precos };
  }

  async detalhar(id: string) {
    const { rows: [orcamento] } = await this.client.query(`
      SELECT ${campos}, o.pedido_texto, o.observacao
      FROM orcamento o WHERE o.empresa_id = $1 AND o.id = $3
    `, [this.empresa, this.precos, id]);
    if (!orcamento) throw new ErroAcesso(404, "Orçamento não encontrado");

    const referencias = (await this.client.query(`
      SELECT r.obra_id, o.nome AS obra_nome, r.similaridade
      FROM orcamento_referencia r JOIN obra o ON o.id = r.obra_id AND o.empresa_id = r.empresa_id
      WHERE r.empresa_id = $1 AND r.orcamento_id = $2 ORDER BY r.similaridade DESC NULLS LAST, o.id
    `, [this.empresa, id])).rows;
    const referenciasComuns = (await this.client.query<{ modelo_versao_id: string }>(`
      SELECT v.id::text AS modelo_versao_id, v.codigo, v.versao, v.titulo, v.estado, r.similaridade
      FROM orcamento_referencia r JOIN modelo_obra_versao v ON v.id = r.modelo_versao_id
      WHERE r.empresa_id = $1 AND r.orcamento_id = $2 AND r.origem = 'comum'
      ORDER BY r.similaridade DESC NULLS LAST, v.id
    `, [this.empresa, id])).rows.map((r) => ({ ...r, modelo_versao_id: inteiroJson(r.modelo_versao_id) }));
    const itens = (await this.client.query<{ id: string }>(`
      SELECT id, descricao, unidade, quantidade, CASE WHEN $3 THEN custo_unitario END AS custo_unitario,
             estatistica, estatistica_custo, ajustado, n_obras, planejamento IS NOT NULL AS servico_calculado,
             CASE WHEN $3 THEN planejamento->>'custo' END AS custo_calculado
      FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2 ORDER BY ordem, id
    `, [this.empresa, id, this.precos])).rows;
    const origens = this.projetos && itens.length ? (await this.client.query<{ orcamento_item_id: string }>(`
      SELECT og.orcamento_item_id, d.nome_arquivo, d.revisao, i.aba, i.linha,
             i.id::text AS item_planilha_id, o.id AS obra_id, o.nome AS obra_nome
      ${documentosRevisados}
      JOIN orcamento_item_origem og ON og.item_planilha_id = i.id AND og.empresa_id = i.empresa_id
      JOIN obra o ON o.id = i.obra_id AND o.empresa_id = i.empresa_id
      WHERE i.empresa_id = $1 AND og.orcamento_item_id = ANY($2::uuid[]) AND ${itensRevisados}
      ORDER BY d.id, i.aba, i.linha
    `, [this.empresa, itens.map((item) => item.id)])).rows : [];
    const porItem = new Map<string, object[]>();
    for (const { orcamento_item_id, ...origem } of origens) {
      const grupo = porItem.get(orcamento_item_id) ?? [];
      grupo.push(origem);
      porItem.set(orcamento_item_id, grupo);
    }
    const planejamento = await planejamentoDoOrcamento(this.client, this.empresa, id);
    const calculo = planejamento?.calculo && { ...planejamento.calculo, pode_ver_precos: this.precos };
    const { id: orcamentoId, codigo, titulo, status, criado_em, total, autor, pedido_texto, observacao } = orcamento;
    return { id: orcamentoId, codigo, titulo, status, criado_em, total, autor, n_itens: 0, itens_sem_custo: 0, cliente: null,
      pedido_texto, observacao, referencias, referencias_comuns: referenciasComuns,
      planejamento: planejamento ? {
        ...planejamento, calculo: calculo && (this.precos ? calculo : mascararPrecosDeServico(calculo)),
      } : null,
      itens: itens.map((item) => ({ ...item, origens: porItem.get(item.id) ?? [] })),
      pode_ver_precos: this.precos, rascunho_versao: await versaoDoRascunho(this.client, this.empresa, orcamentoId),
      politica_preco: politicaParaLeitor(await politicaDaEmpresa(this.client, this.empresa), this.fornecedores) };
  }

  async propostas() {
    return (await this.client.query(`
      SELECT o.id, ${anoCivil("o.criado_em")} AS ano, o.codigo AS numero, c.nome AS cliente,
             coalesce(b.nome, o.titulo) AS obra, b.cidade AS municipio, coalesce(b.uf, c.uf) AS estado,
             o.status, b.tipologia AS categoria, ${autor} AS orcamentista,
             ${dataCivil("o.criado_em")} AS solicitacao, ${dataCivil("o.validado_em")} AS entrega,
             b.area_m2 AS area, materiais.concreto, nullif(materiais.aco, 0) AS aco
      FROM orcamento o
      LEFT JOIN cliente c ON c.id = o.cliente_id AND c.empresa_id = o.empresa_id
      LEFT JOIN obra b ON b.id = o.obra_id AND b.empresa_id = o.empresa_id
      CROSS JOIN LATERAL (
        SELECT sum(i.quantidade) FILTER (WHERE lower(i.unidade) IN ('m³','m3')
              AND i.descricao ILIKE ANY (ARRAY['%concreto%', 'conc%'])) AS concreto,
               sum(i.quantidade * CASE WHEN lower(i.unidade) IN ('t', 'ton') THEN 1000 ELSE 1 END)
                 FILTER (WHERE lower(i.unidade) IN ('kg', 't', 'ton')
                   AND i.descricao ILIKE ANY (ARRAY['aço%', 'aco%', '%aço ca%', '%aco ca%'])) AS aco
        FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id
      ) materiais
      WHERE o.empresa_id = $1 ORDER BY o.criado_em, o.id
    `, [this.empresa])).rows;
  }
}
