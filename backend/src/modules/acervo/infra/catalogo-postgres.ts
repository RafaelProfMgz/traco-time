import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { CatalogoLeitura } from "../application/catalogo.service";
import type { FatorDoModelo, FiltroCatalogo, ModeloDetalhado, ModeloDoCatalogo, QuantitativoDoModelo } from "../domain/catalogo";
import { inteiroJson } from "./inteiro-json";
import { instanteIso, naEmpresa } from "./transacao-empresa";

const COLUNAS = `v.id::text AS id, v.codigo, v.versao, v.titulo, v.tipologia, v.uf::text AS uf,
  v.porte_min_m2::text AS porte_min_m2, v.porte_max_m2::text AS porte_max_m2, v.area_m2::text AS area_m2,
  to_char(v.data_base, 'YYYY-MM') AS data_base, v.origem, v.autorizacao_uso, v.estado,
  ${instanteIso("v.publicada_em")} AS publicada_em,
  CASE WHEN v.retirada_em IS NULL THEN NULL ELSE ${instanteIso("v.retirada_em")} END AS retirada_em`;

type Linha = Omit<ModeloDoCatalogo, "id"> & { id: string };

const modelo = ({ id, ...resto }: Linha): ModeloDoCatalogo => ({ id: inteiroJson(id), ...resto });

/** Consultas do catálogo comum com o papel de runtime (só SELECT, sem RLS: o catálogo não tem empresa). Valores por parâmetro. */
export async function listarModelos(client: Pick<PoolClient, "query">, filtro: FiltroCatalogo, limite: number) {
  const { rows } = await client.query<Linha>(`
    SELECT ${COLUNAS} FROM modelo_obra_versao v
    WHERE v.estado = 'publicada'
      AND ($1::text IS NULL OR public.sinapi_normalizar(btrim(v.tipologia)) = public.sinapi_normalizar(btrim($1::text)))
      AND ($2::text IS NULL OR v.uf = $2::bpchar)
      AND ($3::numeric IS NULL OR (v.porte_min_m2 <= $3::numeric AND (v.porte_max_m2 IS NULL OR $3::numeric <= v.porte_max_m2)))
    ORDER BY v.tipologia, v.uf, v.codigo, v.versao DESC
    LIMIT $4
  `, [filtro.tipologia ?? null, filtro.uf ?? null, filtro.area_m2 ?? null, limite]);
  return rows.map(modelo);
}

export async function detalharModelo(client: Pick<PoolClient, "query">, id: string): Promise<ModeloDetalhado | null> {
  const { rows: [linha] } = await client.query<Linha & { motivo_retirada: string | null }>(`
    SELECT ${COLUNAS}, v.motivo_retirada FROM modelo_obra_versao v WHERE v.id = $1::bigint
  `, [id]);
  if (!linha) return null;
  const quantitativos = (await client.query<QuantitativoDoModelo>(`
    SELECT item, unidade, quantidade::text AS quantidade FROM modelo_obra_quantitativo WHERE versao_id = $1::bigint ORDER BY ordem
  `, [id])).rows;
  const fatores = (await client.query<FatorDoModelo>(`
    SELECT servico, insumo, unidade, por_unidade, fator::text AS fator FROM modelo_obra_fator WHERE versao_id = $1::bigint ORDER BY ordem
  `, [id])).rows;
  const { motivo_retirada, ...resto } = linha;
  return { ...modelo(resto), motivo_retirada, quantitativos, fatores };
}

@Injectable()
export class CatalogoPostgres implements CatalogoLeitura {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  listar(ator: Ator, empresa: string | undefined, permissao: string, filtro: FiltroCatalogo, limite: number) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client) => listarModelos(client, filtro, limite));
  }

  detalhar(ator: Ator, empresa: string | undefined, permissao: string, id: string) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client) => detalharModelo(client, id));
  }
}
