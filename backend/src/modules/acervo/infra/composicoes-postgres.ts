import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { ComposicoesEmpresaTx, ComposicoesGravacao, ComposicoesRepositorio } from "../application/composicoes.service";
import {
  conteudoSha256, type Composicao, type ItemComposicao, type NovaComposicao, type OrigemComposicao, type UsoCusto,
} from "../domain/composicao";
import { naEmpresa } from "./transacao-empresa";

type Cliente = Pick<PoolClient, "query">;

/**
 * Tabelas de cada origem. `$1` é sempre a empresa: na comum ele vai NULL e o filtro `$1::uuid IS NULL` não restringe nada
 * (o catálogo comum não tem empresa). Na da empresa o RLS já isola; o filtro explícito só ajuda o índice.
 */
const TABELAS = {
  empresa: {
    versao: "composicao_empresa_versao", item: "composicao_empresa_item",
    daEmpresa: "v.empresa_id = $1::uuid", junta: "i.empresa_id = v.empresa_id AND i.versao_id = v.id",
  },
  comum: {
    versao: "composicao_comum_versao", item: "composicao_comum_item",
    daEmpresa: "$1::uuid IS NULL", junta: "i.versao_id = v.id",
  },
} as const;

type Cabecalho = Omit<Composicao, "itens">;

const COLUNAS_VERSAO = `v.id::text AS id, v.versao, v.codigo, v.descricao, v.unidade,
  to_char(v.vigente_desde, 'YYYY-MM-DD') AS vigente_desde, v.usa_custo`;
const COLUNAS_ITEM = `i.versao_id::text AS versao_id, i.tipo, i.codigo, i.descricao, i.unidade, i.coeficiente::text AS coeficiente,
  i.especialidade, i.perda_pct::text AS perda_pct, i.perda_inclusa_no_coeficiente, i.composicao_filha_codigo`;

const empresaDe = (origem: OrigemComposicao, empresa: string | null) => (origem === "empresa" ? empresa : null);

async function comItens(db: Cliente, origem: OrigemComposicao, cabecalhos: Omit<Cabecalho, "origem">[]): Promise<Composicao[]> {
  if (!cabecalhos.length) return [];
  const t = TABELAS[origem];
  const { rows } = await db.query<ItemComposicao & { versao_id: string }>(`
    SELECT ${COLUNAS_ITEM} FROM ${t.item} i WHERE i.versao_id = ANY($1::uuid[]) ORDER BY i.versao_id, i.ordem
  `, [cabecalhos.map((c) => c.id)]);
  const porVersao = new Map<string, ItemComposicao[]>();
  for (const { versao_id, ...item } of rows) porVersao.set(versao_id, [...(porVersao.get(versao_id) ?? []), item]);
  return cabecalhos.map((c) => ({ ...c, origem, itens: porVersao.get(c.id) ?? [] }));
}

/** Última versão de cada código com vigente_desde <= dataBase, nesta origem. */
async function vigentes(db: Cliente, origem: OrigemComposicao, empresa: string | null, codigos: string[], dataBase: string) {
  if (!codigos.length) return [];
  const t = TABELAS[origem];
  const { rows } = await db.query<Omit<Cabecalho, "origem">>(`
    SELECT DISTINCT ON (v.codigo) ${COLUNAS_VERSAO} FROM ${t.versao} v
    WHERE ${t.daEmpresa} AND v.codigo = ANY($2::text[]) AND v.vigente_desde <= $3::date
    ORDER BY v.codigo, v.vigente_desde DESC, v.versao DESC
  `, [empresaDe(origem, empresa), codigos, dataBase]);
  return comItens(db, origem, rows);
}

/** A empresa vem antes da comum: a comum só preenche os códigos que a empresa não tem vigentes na data. */
export async function obterComposicoes(
  db: Cliente, empresa: string | null, codigos: string[], dataBase: string, origens: OrigemComposicao[],
): Promise<Map<string, Composicao>> {
  const achadas = new Map<string, Composicao>();
  for (const origem of origens) {
    const faltam = codigos.filter((c) => !achadas.has(c));
    for (const composicao of await vigentes(db, origem, empresa, faltam, dataBase)) achadas.set(composicao.codigo, composicao);
  }
  return achadas;
}

/** Gravação numa origem; `citaveis` são as origens em que uma filha pode estar (a empresa cita a própria e a comum). */
class Gravacao implements ComposicoesGravacao {
  constructor(
    protected readonly db: Cliente,
    private readonly origem: OrigemComposicao,
    protected readonly empresa: string | null,
    private readonly citaveis: OrigemComposicao[],
    private readonly usuario: string | null = null,
  ) {}

  async travar(codigo: string) {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`composicao:${this.origem}:${this.empresa ?? ""}:${codigo}`]);
  }

  async ultima(codigo: string) {
    const t = TABELAS[this.origem];
    const { rows: [linha] } = await this.db.query<{ versao: number | null; vigente_desde: string | null }>(`
      SELECT max(v.versao)::int AS versao, to_char(max(v.vigente_desde), 'YYYY-MM-DD') AS vigente_desde
      FROM ${t.versao} v WHERE ${t.daEmpresa} AND v.codigo = $2
    `, [empresaDe(this.origem, this.empresa), codigo]);
    return linha?.versao ? { versao: linha.versao, vigente_desde: linha.vigente_desde as string } : null;
  }

  async existentes(codigos: string[], data: string) {
    const achados = new Set<string>();
    for (const origem of this.citaveis) {
      const t = TABELAS[origem];
      const { rows } = await this.db.query<{ codigo: string }>(`
        SELECT DISTINCT v.codigo FROM ${t.versao} v WHERE ${t.daEmpresa} AND v.codigo = ANY($2::text[]) AND v.vigente_desde <= $3::date
      `, [empresaDe(origem, this.empresa), codigos, data]);
      for (const { codigo } of rows) achados.add(codigo);
    }
    return [...achados];
  }

  /** Versões que podem vigorar em algum dia a partir de `desde`: as que começam depois e a vigente em `desde`. */
  async filhasDe(codigos: string[], desde: string) {
    const filhas = new Map<string, Set<string>>();
    for (const origem of this.citaveis) {
      const t = TABELAS[origem];
      const { rows } = await this.db.query<{ codigo: string; filha: string }>(`
        SELECT DISTINCT v.codigo, i.composicao_filha_codigo AS filha
        FROM ${t.versao} v JOIN ${t.item} i ON ${t.junta}
        WHERE ${t.daEmpresa} AND v.codigo = ANY($2::text[]) AND i.composicao_filha_codigo IS NOT NULL
          AND (v.vigente_desde >= $3::date OR NOT EXISTS (
            SELECT 1 FROM ${t.versao} w
            WHERE w.codigo = v.codigo AND ${t.daEmpresa.replaceAll("v.", "w.")} AND w.vigente_desde <= $3::date
              AND (w.vigente_desde, w.versao) > (v.vigente_desde, v.versao)))
      `, [empresaDe(origem, this.empresa), codigos, desde]);
      for (const { codigo, filha } of rows) filhas.set(codigo, (filhas.get(codigo) ?? new Set()).add(filha));
    }
    return new Map([...filhas].map(([codigo, conjunto]) => [codigo, [...conjunto]]));
  }

  async inserir(nova: NovaComposicao, versao: number): Promise<Composicao> {
    const comum = this.origem === "comum";
    const { rows: [{ id }] } = await this.db.query<{ id: string }>(comum ? `
      INSERT INTO composicao_comum_versao (codigo, versao, descricao, unidade, vigente_desde, usa_custo, fonte, conteudo_sha256)
      VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8) RETURNING id::text AS id
    ` : `
      INSERT INTO composicao_empresa_versao (empresa_id, codigo, versao, descricao, unidade, vigente_desde, usa_custo, criada_por)
      VALUES ($7::uuid, $1, $2, $3, $4, $5::date, $6, $8::uuid) RETURNING id::text AS id
    `, [nova.codigo, versao, nova.descricao, nova.unidade, nova.vigente_desde, nova.usa_custo,
      comum ? nova.fonte : this.empresa, comum ? conteudoSha256(nova) : this.usuario]);
    const i = nova.itens;
    const colunas = `ordem, tipo, codigo, descricao, unidade, coeficiente, especialidade, perda_pct, perda_inclusa_no_coeficiente,
      composicao_filha_codigo`;
    const valores = [i.map((_, n) => n + 1), i.map((x) => x.tipo), i.map((x) => x.codigo), i.map((x) => x.descricao),
      i.map((x) => x.unidade), i.map((x) => x.coeficiente), i.map((x) => x.especialidade), i.map((x) => x.perda_pct),
      i.map((x) => x.perda_inclusa_no_coeficiente), i.map((x) => x.composicao_filha_codigo)];
    const unnest = `unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::numeric[], $8::text[], $9::numeric[],
      $10::boolean[], $11::text[]) AS t(${colunas})`;
    await this.db.query(comum ? `
      INSERT INTO composicao_comum_item (versao_id, ${colunas}) SELECT $1::uuid, t.* FROM ${unnest}
    ` : `
      INSERT INTO composicao_empresa_item (empresa_id, versao_id, ${colunas}) SELECT $12::uuid, $1::uuid, t.* FROM ${unnest}
    `, [id, ...valores, ...(comum ? [] : [this.empresa])]);
    return {
      id, versao, codigo: nova.codigo, descricao: nova.descricao, unidade: nova.unidade, origem: this.origem,
      vigente_desde: nova.vigente_desde, usa_custo: nova.usa_custo as UsoCusto, itens: nova.itens,
    };
  }
}

/** Curadoria do catálogo comum (papel dono). Filhas só podem ser comuns. */
export class ComposicoesComumTx extends Gravacao {
  constructor(db: Cliente) {
    super(db, "comum", null, ["comum"]);
  }

  /** Versão já publicada com exatamente este conteúdo, se houver (republicar não cria versão). */
  async mesmoConteudo(nova: NovaComposicao): Promise<Composicao | null> {
    const { rows } = await this.db.query<Omit<Cabecalho, "origem">>(`
      SELECT ${COLUNAS_VERSAO} FROM composicao_comum_versao v WHERE v.codigo = $1 AND v.conteudo_sha256 = $2
    `, [nova.codigo, conteudoSha256(nova)]);
    return (await comItens(this.db, "comum", rows))[0] ?? null;
  }
}

/** Composições da empresa ativa sob o RLS do traco_app. Filhas podem ser da empresa ou comuns. */
export class ComposicoesDaEmpresaTx extends Gravacao implements ComposicoesEmpresaTx {
  constructor(db: Cliente, empresa: string, usuario: string) {
    super(db, "empresa", empresa, ["empresa", "comum"], usuario);
  }

  obter(codigos: string[], dataBase: string, origens: OrigemComposicao[]) {
    return obterComposicoes(this.db, this.empresa, codigos, dataBase, origens);
  }

  async listar(codigo: string | undefined, limite: number) {
    const { rows } = await this.db.query<Omit<Cabecalho, "origem">>(`
      SELECT ${COLUNAS_VERSAO} FROM composicao_empresa_versao v
      WHERE v.empresa_id = $1::uuid AND ($2::text IS NULL OR v.codigo = $2::text)
      ORDER BY v.codigo, v.versao DESC LIMIT $3
    `, [this.empresa, codigo ?? null, limite]);
    return comItens(this.db, "empresa", rows);
  }
}

@Injectable()
export class ComposicoesPostgres implements ComposicoesRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string, executar: (tx: ComposicoesEmpresaTx) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao,
      (client, vinculo) => executar(new ComposicoesDaEmpresaTx(client, vinculo.id, ator.usuario.id)));
  }
}
