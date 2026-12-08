import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { PostgresService } from "../../../infra/database/postgres.service";
import type { ChaveReferencia, SinapiDados } from "../application/portas";
import type {
  Composicao, Criterio, Insumo, ItemComposicao, ItemSinapi, Referencia, Regime, TipoSinapi, Uf,
} from "../domain/sinapi";

type Consulta = Pick<PoolClient, "query">;

const REFERENCIA = `
  JOIN sinapi_referencia r ON r.id = x.referencia_id
  WHERE r.uf = $1 AND r.regime = $2 AND r.mes = ($3::text || '-01')::date
`;

const ORDEM_TEXTO = `
  ORDER BY (strpos(x.descricao_busca, public.sinapi_normalizar($5)) = 1) DESC, length(x.descricao), length(x.codigo), x.codigo
`;

const TERMOS = `
  AND NOT EXISTS (
    SELECT 1 FROM unnest($4::text[]) AS t(termo)
    WHERE strpos(x.descricao_busca, public.sinapi_normalizar(t.termo)) = 0
  )
`;

const COLUNAS: Record<TipoSinapi, { tabela: string; colunas: string }> = {
  insumo: {
    tabela: "sinapi_insumo",
    colunas: "x.codigo, x.descricao, x.unidade, x.classificacao, x.origem_preco, x.preco::text AS preco",
  },
  composicao: {
    tabela: "sinapi_composicao",
    colunas: "x.codigo, x.descricao, x.unidade, x.grupo, x.situacao, x.custo::text AS custo, x.percentual_as::text AS percentual_as",
  },
};

type LinhaInsumo = Omit<Insumo, "tipo">;
type LinhaComposicao = Omit<Composicao, "tipo">;

const insumo = (linha: LinhaInsumo): Insumo => ({
  tipo: "insumo", codigo: linha.codigo, descricao: linha.descricao, unidade: linha.unidade,
  classificacao: linha.classificacao, origem_preco: linha.origem_preco, preco: linha.preco,
});

const composicao = (linha: LinhaComposicao): Composicao => ({
  tipo: "composicao", codigo: linha.codigo, descricao: linha.descricao, unidade: linha.unidade, grupo: linha.grupo,
  situacao: linha.situacao, custo: linha.custo, percentual_as: linha.percentual_as,
});

/** Consultas da base SINAPI com o papel de runtime (só SELECT). Valores sempre por parâmetro. */
async function referenciaMaisRecente(db: Consulta, uf: Uf, regime: Regime, mes: string | null, ate: boolean): Promise<Referencia | null> {
  const { rows } = await db.query<{ uf: Uf; mes: string; regime: Regime; arquivo: string; importado_em: Date }>(`
    SELECT uf, to_char(mes, 'YYYY-MM') AS mes, regime, arquivo, importado_em
    FROM sinapi_referencia
    WHERE uf = $1 AND regime = $2
      AND ($3::text IS NULL OR CASE WHEN $4::boolean THEN mes <= ($3::text || '-01')::date ELSE mes = ($3::text || '-01')::date END)
    ORDER BY mes DESC
    LIMIT 1
  `, [uf, regime, mes, ate]);
  const linha = rows[0];
  if (!linha) return null;
  return { uf: linha.uf, mes: linha.mes, regime: linha.regime, arquivo: linha.arquivo, importado_em: linha.importado_em.toISOString() };
}

export function lerReferencia(db: Consulta, uf: Uf, regime: Regime, mes: string | null): Promise<Referencia | null> {
  return referenciaMaisRecente(db, uf, regime, mes, false);
}

export function lerReferenciaAte(db: Consulta, uf: Uf, regime: Regime, ate: string): Promise<Referencia | null> {
  return referenciaMaisRecente(db, uf, regime, ate, true);
}

export async function itensPorCodigos(db: Consulta, chave: ChaveReferencia, codigos: string[]): Promise<ItemSinapi[]> {
  const parametros = [chave.uf, chave.regime, chave.mes, codigos];
  const filtro = `${REFERENCIA} AND x.codigo = ANY($4::text[]) ORDER BY x.codigo`;
  const insumos = await db.query<LinhaInsumo>(`SELECT ${COLUNAS.insumo.colunas} FROM sinapi_insumo x ${filtro}`, parametros);
  const composicoes = await db.query<LinhaComposicao>(`SELECT ${COLUNAS.composicao.colunas} FROM sinapi_composicao x ${filtro}`, parametros);
  return [...insumos.rows.map(insumo), ...composicoes.rows.map(composicao)];
}

export async function buscarItens(
  db: Consulta, chave: ChaveReferencia, tipo: TipoSinapi, criterio: Criterio, limite: number,
): Promise<ItemSinapi[]> {
  const { tabela, colunas } = COLUNAS[tipo];
  const base = [chave.uf, chave.regime, chave.mes];
  const { rows } = "codigo" in criterio
    ? await db.query(`SELECT ${colunas} FROM ${tabela} x ${REFERENCIA} AND x.codigo = $4`, [...base, criterio.codigo])
    : await db.query(
      `SELECT ${colunas} FROM ${tabela} x ${REFERENCIA} ${TERMOS} ${ORDEM_TEXTO} LIMIT $6`,
      [...base, criterio.termos, criterio.termos[0], limite],
    );
  return tipo === "insumo" ? (rows as LinhaInsumo[]).map(insumo) : (rows as LinhaComposicao[]).map(composicao);
}

export async function abrirComposicao(
  db: Consulta, chave: ChaveReferencia, codigo: string,
): Promise<{ composicao: Composicao; itens: ItemComposicao[] } | null> {
  const base = [chave.uf, chave.regime, chave.mes];
  const { rows } = await db.query<LinhaComposicao & { referencia_id: string }>(
    `SELECT ${COLUNAS.composicao.colunas}, x.referencia_id::text AS referencia_id FROM sinapi_composicao x ${REFERENCIA} AND x.codigo = $4`,
    [...base, codigo],
  );
  const linha = rows[0];
  if (!linha) return null;
  const itens = await db.query<ItemComposicao>(`
    SELECT it.ordem,
           CASE WHEN it.insumo_codigo IS NOT NULL THEN 'insumo' ELSE 'composicao' END AS tipo,
           coalesce(it.insumo_codigo, it.composicao_filha_codigo) AS codigo,
           coalesce(i.descricao, f.descricao, it.descricao) AS descricao,
           coalesce(i.unidade, f.unidade, it.unidade) AS unidade,
           it.coeficiente::text AS coeficiente,
           CASE WHEN it.insumo_codigo IS NOT NULL THEN i.preco::text ELSE f.custo::text END AS preco_unitario
    FROM sinapi_composicao_item it
    LEFT JOIN sinapi_insumo i ON i.referencia_id = it.referencia_id AND i.codigo = it.insumo_codigo
    LEFT JOIN sinapi_composicao f ON f.referencia_id = it.referencia_id AND f.codigo = it.composicao_filha_codigo
    WHERE it.referencia_id = $1::bigint AND it.composicao_codigo = $2
    ORDER BY it.ordem
  `, [linha.referencia_id, codigo]);
  return {
    composicao: composicao(linha),
    itens: itens.rows.map((item) => ({ ...item, ordem: Number(item.ordem) })),
  };
}

@Injectable()
export class SinapiPostgres implements SinapiDados {
  constructor(private readonly postgres: PostgresService) {}

  referencia(uf: Uf, regime: Regime, mes: string | null) {
    return this.postgres.transaction((db) => lerReferencia(db, uf, regime, mes));
  }

  referenciaAte(uf: Uf, regime: Regime, ate: string) {
    return this.postgres.transaction((db) => lerReferenciaAte(db, uf, regime, ate));
  }

  buscar(chave: ChaveReferencia, tipo: TipoSinapi, criterio: Criterio, limite: number) {
    return this.postgres.transaction((db) => buscarItens(db, chave, tipo, criterio, limite));
  }

  porCodigos(chave: ChaveReferencia, codigos: string[]) {
    return this.postgres.transaction((db) => itensPorCodigos(db, chave, codigos));
  }

  composicao(chave: ChaveReferencia, codigo: string) {
    return this.postgres.transaction((db) => abrirComposicao(db, chave, codigo));
  }
}
