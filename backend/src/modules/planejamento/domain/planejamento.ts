export const PERMISSAO_PLANEJAR = "obra:ver";

export const CAMPOS_NUMERICOS = ["area", "capacidade", "comprimento", "largura", "altura"] as const;
export type CampoNumerico = (typeof CAMPOS_NUMERICOS)[number];
export const CAMPOS_CHAVES = ["tipologia", ...CAMPOS_NUMERICOS, "fundacao", "uf"] as const;
export type CampoChave = (typeof CAMPOS_CHAVES)[number];

export const DETALHE_BUSCA_INDISPONIVEL = "Busca temporariamente indisponível";
export const DETALHE_RANKING_INDISPONIVEL = "Ranking de semelhança temporariamente indisponível";
export const DETALHE_ASSISTENTE_INDISPONIVEL = "Assistente temporariamente indisponível";
export const DETALHE_LEITURA_INDISPONIVEL = "Leitura de anexos temporariamente indisponível";
export const MENSAGEM_NAO_FINITO = "Value error, as medidas informadas não produzem uma comparação numérica válida";

/**
 * Chaves do pedido já validadas. Medidas guardam o decimal como foi recebido (sem `_` e sem espaços)
 * e `null` quando não informadas: nunca são preenchidas com estimativa.
 */
export type Chaves = { tipologia: string; fundacao: string | null; uf: string | null } & Record<CampoNumerico, string | null>;

/** Obra candidata com os campos de projeto revisados. Decimais em texto, como o `Decimal` do legado; `null` = não identificado. */
export interface ObraReferencia {
  id: number;
  nome: string;
  tipologia: string;
  cidade: string | null;
  uf: string | null;
  ano: number | null;
  area_m2: string | null;
  status: string;
  comprimento: string | null;
  largura: string | null;
  altura: string | null;
  capacidade: string | null;
  fundacao: string | null;
  arquivo: string | null;
}

export interface CampoComparado {
  campo: string;
  diferenca_pct: number;
}

export interface ObraSemelhante {
  obra: ObraReferencia;
  similaridade: number;
  comparados: CampoComparado[];
  ausentes: string[];
}

export interface ObrasSemelhantes {
  semelhantes: ObraSemelhante[];
  fator_faixa: number | null;
}

/** Atributos comparáveis enviados ao serviço de similaridade. Ausência é `null`. */
export type AtributosRanking = { tipologia: string; fundacao: string | null; uf: string | null } & Record<CampoNumerico, number | null>;
export type CandidatoRanking = AtributosRanking & { id: string };

export interface ResultadoRanking {
  id: string;
  similaridade: number;
  comparados: CampoComparado[];
  ausentes: string[];
}

export class BuscaIndisponivel extends Error {
  constructor(motivo = DETALHE_BUSCA_INDISPONIVEL) {
    super(motivo);
  }
}

/** Serviço de similaridade fora do ar, lento, recusando a chamada ou com resposta inválida. Nunca vira lista vazia. */
export class RankingIndisponivel extends Error {
  constructor(motivo: string) {
    super(motivo);
  }
}

/** Entrada finita cujo cálculo não tem saída numérica válida (422 do serviço de similaridade). */
export class RankingNaoFinito extends Error {
  constructor() {
    super(MENSAGEM_NAO_FINITO);
  }
}

/** Pedido só com anexos e nenhum deles lido porque o leitor está fora do ar. Nunca vira resultado vazio. */
export class LeituraIndisponivel extends Error {
  constructor() {
    super(DETALHE_LEITURA_INDISPONIVEL);
  }
}

/** Pedido só com anexos e nenhum deles com texto legível: não há de onde tirar as chaves (422 com `detail` em texto). */
export class LeituraPendente extends Error {}

/** Assistente desligado, Bedrock fora do ar ou chamada recusada. */
export class IaErro extends Error {
  constructor(motivo: string) {
    super(motivo);
  }
}

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

/** Texto de um decimal como o `str(Decimal)` do Python: preserva zeros à direita e usa expoente nos mesmos casos. */
export function decimalPython(texto: string): string {
  const partes = DECIMAL.exec(texto.trim());
  if (!partes || (!partes[2] && !partes[3])) throw new TypeError(`decimal inválido: ${texto}`);
  const [, sinal, inteira, fracao = "", literal = "0"] = partes;
  const coeficiente = `${inteira}${fracao}`.replace(/^0+(?=\d)/, "") || "0";
  const expoente = BigInt(literal) - BigInt(fracao.length);
  const ajustado = expoente + BigInt(coeficiente.length) - 1n;
  const negativo = sinal === "-" ? "-" : "";
  if (expoente <= 0n && ajustado >= -6n) {
    if (expoente === 0n) return `${negativo}${coeficiente}`;
    const ponto = coeficiente.length + Number(expoente);
    if (ponto > 0) return `${negativo}${coeficiente.slice(0, ponto)}.${coeficiente.slice(ponto)}`;
    return `${negativo}0.${"0".repeat(-ponto)}${coeficiente}`;
  }
  const mantissa = coeficiente.length > 1 ? `${coeficiente[0]}.${coeficiente.slice(1)}` : coeficiente;
  return `${negativo}${mantissa}E${ajustado >= 0n ? "+" : ""}${ajustado}`;
}

export function atributosDoPedido(chaves: Chaves): AtributosRanking {
  const numero = (valor: string | null) => (valor === null ? null : Number(valor));
  return {
    tipologia: chaves.tipologia,
    area: numero(chaves.area),
    capacidade: numero(chaves.capacidade),
    comprimento: numero(chaves.comprimento),
    largura: numero(chaves.largura),
    altura: numero(chaves.altura),
    fundacao: chaves.fundacao,
    uf: chaves.uf,
  };
}

export function atributosDaObra(obra: ObraReferencia): CandidatoRanking {
  const numero = (valor: string | null) => (valor === null ? null : Number(valor));
  return {
    id: String(obra.id),
    tipologia: obra.tipologia,
    area: numero(obra.area_m2),
    capacidade: numero(obra.capacidade),
    comprimento: numero(obra.comprimento),
    largura: numero(obra.largura),
    altura: numero(obra.altura),
    fundacao: obra.fundacao,
    uf: obra.uf,
  };
}

/** Medidas do pré-filtro: só as informadas e diferentes de zero, como o `if getattr(chaves, campo)` do legado. */
export function medidasDoPedido(chaves: Chaves): Partial<Record<CampoNumerico, number>> {
  const medidas: Partial<Record<CampoNumerico, number>> = {};
  for (const campo of CAMPOS_NUMERICOS) {
    const valor = chaves[campo];
    if (valor !== null && Number(valor)) medidas[campo] = Number(valor);
  }
  return medidas;
}

/** Chaves como o `model_dump(mode="json")` do legado: decimais no formato do `Decimal`. */
export function chavesJson(chaves: Chaves): Chaves {
  const decimal = (valor: string | null) => (valor === null ? null : decimalPython(valor));
  return {
    tipologia: chaves.tipologia,
    area: decimal(chaves.area),
    capacidade: decimal(chaves.capacidade),
    comprimento: decimal(chaves.comprimento),
    largura: decimal(chaves.largura),
    altura: decimal(chaves.altura),
    fundacao: chaves.fundacao,
    uf: chaves.uf,
  };
}

/** Reordena e recompõe o resultado do serviço com as obras autorizadas. Id desconhecido ou repetido é resposta inválida. */
export function recompor(resultados: ResultadoRanking[], obras: ObraReferencia[]): ObraSemelhante[] {
  const porId = new Map(obras.map((obra) => [String(obra.id), obra]));
  const vistos = new Set<string>();
  return resultados.map(({ id, similaridade, comparados, ausentes }) => {
    const obra = porId.get(id);
    if (!obra || vistos.has(id)) throw new RankingIndisponivel("resposta do ranking com candidato desconhecido ou repetido");
    vistos.add(id);
    return {
      obra,
      similaridade,
      comparados: comparados.map(({ campo, diferenca_pct }) => ({ campo, diferenca_pct })),
      ausentes: [...ausentes],
    };
  });
}
