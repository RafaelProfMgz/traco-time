import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type {
  ItemParaGravar, OrcamentosRepositorio, OrcamentosTransacao,
} from "../application/orcamentos.service";
import type { CalculoVinculavel } from "../domain/revisao";
import type { SessaoEmpresa } from "../application/precos.service";
import type { ItemAtual, MudancasItem, MudancasOrcamento, OrcamentoAtual } from "../domain/orcamento";
import { OrcamentosPostgres } from "./orcamentos-postgres";
import { naEmpresa } from "./transacao-empresa";
import { itensRevisados, documentosRevisados } from "./itens-revisados.sql";

@Injectable()
export class OrcamentosEscritaPostgres implements OrcamentosRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: OrcamentosTransacao, sessao: SessaoEmpresa) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client, vinculo) =>
      executar(
        new OrcamentosEscritaTx(client, vinculo.id, vinculo.permissoes.includes("projeto:ver"), vinculo.permissoes.includes("preco:ver"),
          vinculo.permissoes.includes("fornecedor:ver")),
        { usuarioId: ator.usuario.id, permissoes: vinculo.permissoes }));
  }
}

const COLUNAS_ORCAMENTO = new Set(["titulo", "pedido_texto", "observacao", "status", "validado_por"]);
const COLUNAS_ITEM = new Set(["descricao", "unidade", "quantidade", "custo_unitario", "estatistica_custo", "ajustado", "justificativa_ajuste"]);

function atribuicoes(mudancas: object, permitidas: Set<string>, primeiro: number) {
  const colunas: string[] = [];
  const valores: unknown[] = [];
  for (const [coluna, valor] of Object.entries(mudancas)) {
    if (coluna === "validado_em") {
      colunas.push(valor === "agora" ? "validado_em = now()" : "validado_em = NULL");
    } else if (permitidas.has(coluna)) {
      valores.push(valor);
      colunas.push(`${coluna} = $${primeiro + valores.length - 1}`);
    } else {
      throw new Error(`Coluna não permitida: ${coluna}`);
    }
  }
  return { sql: [...colunas, "atualizado_em = now()"].join(", "), valores };
}

export class OrcamentosEscritaTx implements OrcamentosTransacao {
  constructor(
    private readonly client: PoolClient,
    private readonly empresa: string,
    private readonly projetos: boolean,
    private readonly precos: boolean,
    private readonly fornecedores: boolean,
  ) {}

  async criacaoPelaChave(usuario: string, chave: string) {
    await this.client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`orcamento-criar:${this.empresa}:${usuario}:${chave}`]);
    const { rows: [orcamento] } = await this.client.query<{ id: string; codigo: string }>(`
      SELECT id, codigo FROM orcamento WHERE empresa_id = $1 AND criado_por = $2 AND chave_criacao = $3
    `, [this.empresa, usuario, chave]);
    return orcamento;
  }

  async planejamento(registro: string, geracao?: string) {
    const { rows: [linha] } = await this.client.query<{ calculo: CalculoVinculavel | null }>(`
      SELECT g.dados AS calculo FROM planejamento_pedido p
      LEFT JOIN planejamento_geracao g ON g.empresa_id = p.empresa_id AND g.pedido_registro_id = p.registro_id AND g.geracao_id = $3
      WHERE p.empresa_id = $1 AND p.registro_id = $2 AND ($3::char(64) IS NULL OR g.geracao_id IS NOT NULL)
    `, [this.empresa, registro, geracao ?? null]);
    return linha;
  }

  async vincularPlanejamento(orcamentoId: string, registro: string, geracao?: string) {
    await this.client.query(`
      INSERT INTO orcamento_planejamento (empresa_id, orcamento_id, pedido_registro_id, geracao_id) VALUES ($1, $2, $3, $4)
    `, [this.empresa, orcamentoId, registro, geracao ?? null]);
  }

  async proximoCodigo(prefixo: string) {
    await this.client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`orcamento-codigo:${this.empresa}`]);
    const { rows: [{ total }] } = await this.client.query<{ total: number }>(`
      SELECT count(*)::int AS total FROM orcamento WHERE empresa_id = $1 AND starts_with(codigo, $2)
    `, [this.empresa, prefixo]);
    return total;
  }

  async obrasDaEmpresa(ids: number[]) {
    const { rows } = await this.client.query<{ id: number }>(`
      SELECT id FROM obra WHERE empresa_id = $1 AND id = ANY($2::integer[])
    `, [this.empresa, ids]);
    return rows.map(({ id }) => id);
  }

  async origensConsultaveis(ids: number[]) {
    const { rows } = await this.client.query<{ id: string }>(`
      SELECT i.id::text AS id ${documentosRevisados}
      WHERE i.empresa_id = $1 AND i.id = ANY($2::bigint[]) AND ${itensRevisados}
    `, [this.empresa, ids.map(String)]);
    return rows.map(({ id }) => Number(id));
  }

  async inserirOrcamento(dados: Parameters<OrcamentosTransacao["inserirOrcamento"]>[0]) {
    const { rows: [{ id }] } = await this.client.query<{ id: string }>(`
      INSERT INTO orcamento (empresa_id, codigo, titulo, pedido_texto, pedido_md, total, criado_por, chave_criacao)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
    `, [this.empresa, dados.codigo, dados.titulo, dados.pedido_texto, dados.pedido_md, dados.total, dados.usuarioId, dados.chave ?? null]);
    return id;
  }

  async inserirItens(orcamentoId: string, itens: ItemParaGravar[]) {
    await this.client.query(`
      INSERT INTO orcamento_item (id, empresa_id, orcamento_id, ordem, descricao, unidade, quantidade, custo_unitario,
                                  estatistica, estatistica_custo, ajustado, n_obras, planejamento)
      SELECT t.id, $1, $2, t.ordem, t.descricao, t.unidade, t.quantidade, t.custo_unitario,
             t.estatistica, t.estatistica_custo, t.ajustado, t.n_obras, t.planejamento::jsonb
      FROM unnest($3::uuid[], $4::integer[], $5::text[], $6::text[], $7::numeric[], $8::numeric[], $9::text[], $10::text[],
                  $11::boolean[], $12::integer[], $13::text[])
        AS t(id, ordem, descricao, unidade, quantidade, custo_unitario, estatistica, estatistica_custo, ajustado, n_obras, planejamento)
    `, [this.empresa, orcamentoId, itens.map((i) => i.id), itens.map((i) => i.ordem), itens.map((i) => i.descricao),
      itens.map((i) => i.unidade), itens.map((i) => i.quantidade), itens.map((i) => i.custo_unitario),
      itens.map((i) => i.estatistica), itens.map((i) => i.estatistica_custo), itens.map((i) => i.ajustado),
      itens.map((i) => i.n_obras), itens.map((i) => i.planejamento ? JSON.stringify(i.planejamento) : null)]);
  }

  async inserirOrigens(origens: { item: string; origem: number }[]) {
    if (!origens.length) return;
    await this.client.query(`
      INSERT INTO orcamento_item_origem (empresa_id, orcamento_item_id, item_planilha_id)
      SELECT $1, t.item, t.origem FROM unnest($2::uuid[], $3::bigint[]) AS t(item, origem)
    `, [this.empresa, origens.map(({ item }) => item), origens.map(({ origem }) => String(origem))]);
  }

  async inserirReferencias(orcamentoId: string, referencias: { obra_id: number; similaridade: string }[]) {
    if (!referencias.length) return;
    await this.client.query(`
      INSERT INTO orcamento_referencia (empresa_id, orcamento_id, obra_id, similaridade)
      SELECT $1, $2, t.obra_id, t.similaridade FROM unnest($3::integer[], $4::numeric[]) AS t(obra_id, similaridade)
    `, [this.empresa, orcamentoId, referencias.map((r) => r.obra_id), referencias.map((r) => r.similaridade)]);
  }

  /**
   * A trava compartilhada (até o fim da transação) faz `retirar` da curadoria esperar este orçamento, e a checagem roda
   * depois dela, já vendo uma retirada que tenha terminado antes. `FOR SHARE` exigiria UPDATE para o traco_app.
   */
  async modelosPublicados(ids: number[]) {
    await this.client.query(`
      SELECT pg_advisory_xact_lock_shared(hashtextextended('modelo-obra-versao:' || t.id, 0))
      FROM (SELECT DISTINCT unnest($1::bigint[]) AS id ORDER BY 1) t
    `, [ids.map(String)]);
    const { rows } = await this.client.query<{ id: string }>(`
      SELECT id::text AS id FROM modelo_obra_versao WHERE id = ANY($1::bigint[]) AND estado = 'publicada'
    `, [ids.map(String)]);
    return rows.map(({ id }) => Number(id));
  }

  async inserirReferenciasComuns(orcamentoId: string, referencias: { modelo_versao_id: number; similaridade: string }[]) {
    if (!referencias.length) return;
    await this.client.query(`
      INSERT INTO orcamento_referencia (empresa_id, orcamento_id, origem, modelo_versao_id, similaridade)
      SELECT $1, $2, 'comum', t.modelo_versao_id, t.similaridade FROM unnest($3::bigint[], $4::numeric[]) AS t(modelo_versao_id, similaridade)
    `, [this.empresa, orcamentoId, referencias.map((r) => String(r.modelo_versao_id)), referencias.map((r) => r.similaridade)]);
  }

  async bloquearOrcamento(id: string) {
    const { rows: [orcamento] } = await this.client.query<OrcamentoAtual>(`
      SELECT titulo, pedido_texto, observacao, status, validado_por FROM orcamento
      WHERE empresa_id = $1 AND id = $2 FOR UPDATE
    `, [this.empresa, id]);
    return orcamento;
  }

  async atualizarOrcamento(id: string, mudancas: MudancasOrcamento) {
    const { sql, valores } = atribuicoes(mudancas, COLUNAS_ORCAMENTO, 3);
    await this.client.query(`UPDATE orcamento SET ${sql} WHERE empresa_id = $1 AND id = $2`, [this.empresa, id, ...valores]);
  }

  async item(orcamentoId: string, itemId: string) {
    const { rows: [item] } = await this.client.query<ItemAtual>(`
      SELECT descricao, unidade, quantidade::text AS quantidade, custo_unitario::text AS custo_unitario,
             estatistica_custo, ajustado, justificativa_ajuste, planejamento IS NOT NULL AS servico_calculado
      FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2 AND id = $3
    `, [this.empresa, orcamentoId, itemId]);
    return item;
  }

  async ultimaOrdem(orcamentoId: string) {
    const { rows: [{ ordem }] } = await this.client.query<{ ordem: number }>(`
      SELECT coalesce(max(ordem), 0)::int AS ordem FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2
    `, [this.empresa, orcamentoId]);
    return ordem;
  }

  async atualizarItem(itemId: string, mudancas: MudancasItem) {
    const { sql, valores } = atribuicoes(mudancas, COLUNAS_ITEM, 3);
    await this.client.query(`UPDATE orcamento_item SET ${sql} WHERE empresa_id = $1 AND id = $2`, [this.empresa, itemId, ...valores]);
  }

  async removerItem(itemId: string) {
    await this.client.query("DELETE FROM orcamento_item WHERE empresa_id = $1 AND id = $2", [this.empresa, itemId]);
  }

  async somaDosItens(orcamentoId: string) {
    const { rows: [soma] } = await this.client.query<{ soma: string | null; com_custo: number }>(`
      SELECT sum(CASE WHEN planejamento IS NULL THEN quantidade * custo_unitario ELSE (planejamento->>'custo')::numeric END)::text AS soma,
             count(custo_unitario)::int AS com_custo
      FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2
    `, [this.empresa, orcamentoId]);
    return { soma: soma.soma, comCusto: soma.com_custo };
  }

  async gravarTotal(orcamentoId: string, total: string | null) {
    await this.client.query(`
      UPDATE orcamento SET total = $3::numeric, atualizado_em = now()
      WHERE empresa_id = $1 AND id = $2 AND total IS DISTINCT FROM $3::numeric
    `, [this.empresa, orcamentoId, total]);
  }

  async salvarPonto() {
    await this.client.query("SAVEPOINT orcamento_escrita");
  }

  async voltarAoPonto() {
    await this.client.query("ROLLBACK TO SAVEPOINT orcamento_escrita");
  }

  ficha(id: string) {
    return new OrcamentosPostgres(this.client, this.empresa, this.projetos, this.precos, this.fornecedores).detalhar(id);
  }
}
