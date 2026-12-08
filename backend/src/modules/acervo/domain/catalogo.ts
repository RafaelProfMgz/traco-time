/** Catálogo comum de obras-modelo: versões curadas, iguais para todas as empresas, sem preço. Decimais em texto; ausência é null. */

export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type Uf = (typeof UFS)[number];

export const ESTADOS_MODELO = ["publicada", "retirada"] as const;
export type EstadoModelo = (typeof ESTADOS_MODELO)[number];

/** Filtros da listagem; `area_m2` escolhe as versões cuja faixa de porte contém a área. */
export interface FiltroCatalogo {
  tipologia?: string;
  uf?: Uf;
  area_m2?: string;
}

export interface ModeloDoCatalogo {
  id: number;
  codigo: string;
  versao: number;
  titulo: string;
  tipologia: string;
  uf: Uf;
  porte_min_m2: string;
  porte_max_m2: string | null;
  area_m2: string | null;
  /** Mês `AAAA-MM`. */
  data_base: string;
  origem: string;
  autorizacao_uso: string;
  estado: EstadoModelo;
  publicada_em: string;
  retirada_em: string | null;
}

export interface QuantitativoDoModelo {
  item: string;
  unidade: string;
  quantidade: string;
}

export interface FatorDoModelo {
  servico: string | null;
  insumo: string;
  unidade: string;
  por_unidade: string;
  fator: string;
}

export interface ModeloDetalhado extends ModeloDoCatalogo {
  motivo_retirada: string | null;
  quantitativos: QuantitativoDoModelo[];
  fatores: FatorDoModelo[];
}

/** Referência comum gravada no orçamento: a versão citada, mesmo que tenha sido retirada depois. */
export interface ReferenciaComumDoOrcamento {
  modelo_versao_id: number;
  codigo: string;
  versao: number;
  titulo: string;
  estado: EstadoModelo;
  similaridade: string | null;
}
