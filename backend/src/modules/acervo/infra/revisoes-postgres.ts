import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { SessaoEmpresa } from "../application/precos.service";
import type {
  ResumoGravado, RevisaoParaGravar, RevisoesRepositorio, RevisoesTransacao,
} from "../application/revisoes.service";
import type {
  EstadoCobertura, ItemDePlanilha, LinhaDoRascunho, LinhaEmitida, RevisaoGravada, ServicoEmitido,
} from "../domain/revisao";
import { documentosRevisados, itensRevisados } from "./itens-revisados.sql";
import { planejamentoDoOrcamento, versaoDoRascunho } from "./orcamentos-postgres";
import { instanteIso, naEmpresa } from "./transacao-empresa";

@Injectable()
export class RevisoesPostgres implements RevisoesRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: RevisoesTransacao, sessao: SessaoEmpresa) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client, vinculo) =>
      executar(new RevisoesTx(client, vinculo.id), { usuarioId: ator.usuario.id, permissoes: vinculo.permissoes }));
  }
}

const data = (coluna: string) => `to_char(${coluna}, 'YYYY-MM-DD')`;

const CABECALHO = `r.id, r.numero, r.orcamento_id, r.estado, ${instanteIso("r.criada_em")} AS criada_em,
  r.responsavel_id, r.responsavel_nome, ${data("r.data_base")} AS data_base,
  r.cobertura, r.itens_precificados, r.itens_pendentes, r.custo_direto::text AS custo_direto,
  r.custo_direto_conhecido::text AS custo_direto_conhecido, r.bdi_pct::text AS bdi_pct, r.preco_final::text AS preco_final`;

interface Cabecalho {
  id: string;
  numero: number;
  orcamento_id: string;
  estado: RevisaoGravada["estado"];
  criada_em: string;
  responsavel_id: string;
  responsavel_nome: string | null;
  data_base: string | null;
  cobertura: EstadoCobertura;
  itens_precificados: number;
  itens_pendentes: number;
  custo_direto: string | null;
  custo_direto_conhecido: string | null;
  bdi_pct: string | null;
  preco_final: string | null;
}

const montar = ({ responsavel_id, responsavel_nome, cobertura, itens_precificados, itens_pendentes, ...resto }: Cabecalho) => ({
  ...resto,
  responsavel: { id: responsavel_id, nome: responsavel_nome },
  cobertura: { estado: cobertura, itens_precificados, itens_pendentes },
});

export class RevisoesTx implements RevisoesTransacao {
  constructor(private readonly client: PoolClient, private readonly empresa: string) {}

  async bloquearOrcamento(id: string) {
    const { rows: [orcamento] } = await this.client.query<{ codigo: string; titulo: string }>(`
      SELECT codigo, titulo FROM orcamento WHERE empresa_id = $1 AND id = $2 FOR UPDATE
    `, [this.empresa, id]);
    return orcamento;
  }

  async orcamentoExiste(id: string) {
    const { rowCount } = await this.client.query("SELECT 1 FROM orcamento WHERE empresa_id = $1 AND id = $2", [this.empresa, id]);
    return rowCount === 1;
  }

  async numeroDaChave(orcamentoId: string, chave: string) {
    const { rows: [linha] } = await this.client.query<{ numero: number }>(`
      SELECT numero FROM revisao_orcamento WHERE empresa_id = $1 AND orcamento_id = $2 AND chave_idempotencia = $3
    `, [this.empresa, orcamentoId, chave]);
    return linha?.numero ?? null;
  }

  async versaoDoRascunho(orcamentoId: string) {
    return (await versaoDoRascunho(this.client, this.empresa, orcamentoId))!;
  }

  async calculoDoRascunho(orcamentoId: string) {
    return (await planejamentoDoOrcamento(this.client, this.empresa, orcamentoId))?.calculo ?? null;
  }

  async linhasDoRascunho(orcamentoId: string): Promise<LinhaDoRascunho[]> {
    const { rows: itens } = await this.client.query<Omit<LinhaDoRascunho, "origens">>(`
      SELECT id AS item_id, descricao, unidade, quantidade::text AS quantidade, custo_unitario::text AS custo_unitario,
             estatistica, estatistica_custo, ajustado, justificativa_ajuste, n_obras, planejamento
      FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2 ORDER BY ordem, id
    `, [this.empresa, orcamentoId]);
    const origens = itens.length ? (await this.client.query<ItemDePlanilha & { orcamento_item_id: string }>(`
      SELECT og.orcamento_item_id, d.nome_arquivo, d.revisao, i.aba, i.linha,
             i.id::text AS item_planilha_id, o.id AS obra_id, o.nome AS obra_nome
      ${documentosRevisados}
      JOIN orcamento_item_origem og ON og.item_planilha_id = i.id AND og.empresa_id = i.empresa_id
      JOIN obra o ON o.id = i.obra_id AND o.empresa_id = i.empresa_id
      WHERE i.empresa_id = $1 AND og.orcamento_item_id = ANY($2::uuid[]) AND ${itensRevisados}
      ORDER BY d.id, i.aba, i.linha
    `, [this.empresa, itens.map((item) => item.item_id)])).rows : [];
    const porItem = new Map<string, ItemDePlanilha[]>();
    for (const { orcamento_item_id, ...origem } of origens) porItem.set(orcamento_item_id, [...porItem.get(orcamento_item_id) ?? [], origem]);
    return itens.map((item) => ({ ...item, origens: porItem.get(item.item_id) ?? [] }));
  }

  async proximoNumero(orcamentoId: string) {
    const { rows: [{ numero }] } = await this.client.query<{ numero: number }>(`
      SELECT coalesce(max(numero), 0)::int + 1 AS numero FROM revisao_orcamento WHERE empresa_id = $1 AND orcamento_id = $2
    `, [this.empresa, orcamentoId]);
    return numero;
  }

  async nomeDoUsuario(id: string) {
    const { rows: [usuario] } = await this.client.query<{ nome: string | null }>(
      "SELECT coalesce(nome, email) AS nome FROM usuario WHERE id = $1", [id]);
    return usuario?.nome ?? null;
  }

  async inserir(orcamentoId: string, r: RevisaoParaGravar) {
    const { rows: [{ id }] } = await this.client.query<{ id: string }>(`
      INSERT INTO revisao_orcamento (empresa_id, orcamento_id, numero, chave_idempotencia, estado, orcamento_codigo, titulo,
        responsavel_id, responsavel_nome, data_base, escopo, exclusoes, premissas, rascunho_versao, cobertura,
        itens_precificados, itens_pendentes, custo_direto, custo_direto_conhecido, bdi_pct, preco_final, pendencias)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb)
      RETURNING id
    `, [this.empresa, orcamentoId, r.numero, r.chave_idempotencia, r.estado, r.orcamento_codigo, r.titulo, r.responsavel.id,
      r.responsavel.nome, r.data_base, r.escopo, r.exclusoes, r.premissas, r.rascunho_versao, r.cobertura.estado,
      r.cobertura.itens_precificados, r.cobertura.itens_pendentes, r.custo_direto, r.custo_direto_conhecido, r.bdi_pct,
      r.preco_final, JSON.stringify(r.pendencias)]);
    if (r.linhas.length) {
      await this.client.query(`
        INSERT INTO revisao_orcamento_linha (empresa_id, revisao_id, ordem, descricao, unidade, quantidade, preco_unitario, custo,
                                             fonte, vigencia, origem)
        SELECT $1, $2, t.ordem, t.descricao, t.unidade, t.quantidade, t.preco_unitario, t.custo, t.fonte, t.vigencia, t.origem::jsonb
        FROM unnest($3::integer[], $4::text[], $5::text[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[], $10::date[],
                    $11::text[]) AS t(ordem, descricao, unidade, quantidade, preco_unitario, custo, fonte, vigencia, origem)
      `, [this.empresa, id, ...colunas(r.linhas, ["ordem", "descricao", "unidade", "quantidade", "preco_unitario", "custo", "fonte",
        "vigencia"]), r.linhas.map((l) => JSON.stringify(l.origem))]);
    }
    if (r.servicos.length) {
      await this.client.query(`
        INSERT INTO revisao_orcamento_servico (empresa_id, revisao_id, ordem, codigo, dados)
        SELECT $1, $2, t.ordem, t.codigo, t.dados::jsonb FROM unnest($3::integer[], $4::text[], $5::text[]) AS t(ordem, codigo, dados)
      `, [this.empresa, id, r.servicos.map((_, i) => i + 1), r.servicos.map((s) => s.codigo), r.servicos.map((s) => JSON.stringify(s))]);
    }
  }

  async revisao(orcamentoId: string, numero: number): Promise<RevisaoGravada | undefined> {
    const { rows: [cabecalho] } = await this.client.query<Cabecalho & Pick<RevisaoGravada,
      "orcamento_codigo" | "titulo" | "escopo" | "exclusoes" | "premissas" | "rascunho_versao" | "pendencias">>(`
      SELECT ${CABECALHO}, r.orcamento_codigo, r.titulo, r.escopo, r.exclusoes, r.premissas, r.rascunho_versao, r.pendencias
      FROM revisao_orcamento r WHERE r.empresa_id = $1 AND r.orcamento_id = $2 AND r.numero = $3
    `, [this.empresa, orcamentoId, numero]);
    if (!cabecalho) return undefined;
    const { orcamento_codigo, titulo, escopo, exclusoes, premissas, rascunho_versao, pendencias, ...resto } = cabecalho;
    const linhas = (await this.client.query<LinhaEmitida>(`
      SELECT ordem, descricao, unidade, quantidade::text AS quantidade, preco_unitario::text AS preco_unitario, custo::text AS custo,
             fonte, ${data("vigencia")} AS vigencia, origem
      FROM revisao_orcamento_linha WHERE empresa_id = $1 AND revisao_id = $2 ORDER BY ordem
    `, [this.empresa, cabecalho.id])).rows;
    const servicos = (await this.client.query<{ dados: ServicoEmitido }>(`
      SELECT dados FROM revisao_orcamento_servico WHERE empresa_id = $1 AND revisao_id = $2 ORDER BY ordem
    `, [this.empresa, cabecalho.id])).rows.map(({ dados }) => dados);
    const { id, orcamento_id, estado, criada_em, responsavel, data_base, cobertura, custo_direto, custo_direto_conhecido, bdi_pct,
      preco_final } = montar(resto);
    return {
      id, numero, orcamento_id, orcamento_codigo, titulo, estado, criada_em, responsavel, data_base, escopo, exclusoes, premissas,
      rascunho_versao, linhas, servicos, cobertura, custo_direto, custo_direto_conhecido, bdi_pct, preco_final, pendencias,
    };
  }

  async resumos(orcamentoId: string): Promise<ResumoGravado[]> {
    const { rows } = await this.client.query<Cabecalho & { n_pendencias: number }>(`
      SELECT ${CABECALHO}, jsonb_array_length(r.pendencias) AS n_pendencias
      FROM revisao_orcamento r WHERE r.empresa_id = $1 AND r.orcamento_id = $2 ORDER BY r.numero DESC
    `, [this.empresa, orcamentoId]);
    return rows.map(({ n_pendencias, ...linha }) => {
      const { id, numero, estado, criada_em, responsavel, data_base, cobertura, custo_direto, custo_direto_conhecido, bdi_pct,
        preco_final } = montar(linha);
      return { id, numero, estado, criada_em, responsavel, data_base, cobertura, custo_direto, custo_direto_conhecido, bdi_pct,
        preco_final, n_pendencias };
    });
  }
}

function colunas<T extends object, K extends keyof T>(linhas: readonly T[], nomes: K[]) {
  return nomes.map((nome) => linhas.map((linha) => linha[nome]));
}
