import type {
  Composicao, Criterio, ItemComposicao, ItemSinapi, Referencia, Regime, TipoSinapi, Uf,
} from "../domain/sinapi";

export interface ChaveReferencia {
  uf: Uf;
  regime: Regime;
  mes: string;
}

/** Leitura da base SINAPI no Postgres (dado público, sem empresa). */
export interface SinapiDados {
  /** A referência do mês pedido ou, sem mês, a mais recente da UF e do regime; null quando não há. */
  referencia(uf: Uf, regime: Regime, mes: string | null): Promise<Referencia | null>;
  /** A referência mais recente da UF e do regime com mês até `ate`; null quando não há. */
  referenciaAte(uf: Uf, regime: Regime, ate: string): Promise<Referencia | null>;
  /** Insumos e composições da referência com esses códigos (já normalizados). */
  porCodigos(chave: ChaveReferencia, codigos: string[]): Promise<ItemSinapi[]>;
  buscar(chave: ChaveReferencia, tipo: TipoSinapi, criterio: Criterio, limite: number): Promise<ItemSinapi[]>;
  composicao(chave: ChaveReferencia, codigo: string): Promise<{ composicao: Composicao; itens: ItemComposicao[] } | null>;
}
