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

/** Onde buscar: as obras da empresa (padrão), o catálogo comum de obras-modelo ou as duas. */
export const BASES = ["minhas", "comum", "ambas"] as const;
export type Base = (typeof BASES)[number];
export const BASE_PADRAO: Base = "minhas";

export type OrigemReferencia = "privada" | "comum";

/**
 * Na base `ambas`, as privadas compatíveis vêm primeiro e o catálogo completa até este total. Igual ao mínimo de
 * candidatas do pré-filtro da busca, para que a complementação só entre quando a empresa tem poucas obras parecidas.
 */
export const MINIMO_REFERENCIAS = 5;
/** Quantas versões do catálogo entram no ranking da base `comum`. */
export const LIMITE_MODELOS = 20;

export const MENSAGEM_FONTE: Record<OrigemReferencia, string> = {
  privada: "Busca nas obras da empresa temporariamente indisponível",
  comum: "Base comum temporariamente indisponível",
};

export interface FonteIndisponivel {
  fonte: OrigemReferencia;
  mensagem: string;
}

/** Versão publicada do catálogo comum vista pelo Planejar: o rótulo e os campos comparáveis. */
export interface ModeloComum {
  modelo_versao_id: number;
  titulo: string;
  tipologia: string;
  uf: string;
  area_m2: string | null;
  estado: string;
}

/** Obra-modelo no lugar da obra: sem id de obra, com o título do modelo como nome e sem campo que o catálogo não tem. */
export type ObraDoModelo = Omit<ObraReferencia, "id"> & { id: null };

export type ObraSemelhante = {
  similaridade: number;
  comparados: CampoComparado[];
  ausentes: string[];
} & (
  | { obra: ObraReferencia; origem: "privada"; modelo_versao_id: null }
  | { obra: ObraDoModelo; origem: "comum"; modelo_versao_id: number }
);

export interface ObrasSemelhantes {
  semelhantes: ObraSemelhante[];
  fator_faixa: number | null;
  base: Base;
  /** Fonte consultada que falhou; a lista mostra só o que as outras devolveram. Vazia quando todas responderam. */
  fontes_indisponiveis: FonteIndisponivel[];
  /** Chaves da busca sem valor: o que falta informar quando nenhuma obra é comparável. */
  lacunas: CampoChave[];
}

/** Ids das obras privadas da lista, na ordem. */
export const idsPrivados = (semelhantes: ObraSemelhante[]) =>
  semelhantes.flatMap((s) => (s.origem === "privada" ? [s.obra.id] : []));

export const lacunasDasChaves = (chaves: Chaves): CampoChave[] => CAMPOS_CHAVES.filter((campo) => chaves[campo] === null);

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

export const MENSAGEM_COMUM_SEM_PERMISSAO = "Sem permissão para consultar a base comum";

/**
 * A fonte comum recusou o ator (403). Em `ambas` vira fonte indisponível com esta mensagem; em `comum`, a única fonte,
 * o 403 original (`causa`) volta ao cliente.
 */
export class ComumSemPermissao extends BuscaIndisponivel {
  constructor(readonly causa: Error) {
    super(MENSAGEM_COMUM_SEM_PERMISSAO);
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

const CHAVE_MODELO = "comum:";

/** O catálogo só tem tipologia, UF e área: as outras medidas vão nulas e entram em `ausentes`, nunca estimadas. */
export function atributosDoModelo(modelo: ModeloComum): CandidatoRanking {
  return {
    id: `${CHAVE_MODELO}${modelo.modelo_versao_id}`,
    tipologia: modelo.tipologia,
    area: modelo.area_m2 === null ? null : Number(modelo.area_m2),
    capacidade: null,
    comprimento: null,
    largura: null,
    altura: null,
    fundacao: null,
    uf: modelo.uf,
  };
}

export function obraDoModelo(modelo: ModeloComum): ObraDoModelo {
  return {
    id: null, nome: modelo.titulo, tipologia: modelo.tipologia, cidade: null, uf: modelo.uf, ano: null, area_m2: modelo.area_m2,
    status: modelo.estado, comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null,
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
  return recomporCom(resultados, porId, (obra) => ({ obra, origem: "privada", modelo_versao_id: null }));
}

/** O mesmo para as versões do catálogo, ranqueadas com o id de `atributosDoModelo`. */
export function recomporModelos(resultados: ResultadoRanking[], modelos: ModeloComum[]): ObraSemelhante[] {
  const porId = new Map(modelos.map((modelo) => [`${CHAVE_MODELO}${modelo.modelo_versao_id}`, modelo]));
  return recomporCom(resultados, porId, (modelo) => ({
    obra: obraDoModelo(modelo), origem: "comum", modelo_versao_id: modelo.modelo_versao_id,
  }));
}

function recomporCom<T>(
  resultados: ResultadoRanking[], porId: Map<string, T>, referencia: (item: T) => Pick<ObraSemelhante, "obra" | "origem" | "modelo_versao_id">,
): ObraSemelhante[] {
  const vistos = new Set<string>();
  return resultados.map(({ id, similaridade, comparados, ausentes }) => {
    const item = porId.get(id);
    if (item === undefined || vistos.has(id)) throw new RankingIndisponivel("resposta do ranking com candidato desconhecido ou repetido");
    vistos.add(id);
    const { obra, origem, modelo_versao_id } = referencia(item);
    return {
      obra,
      similaridade,
      comparados: comparados.map(({ campo, diferenca_pct }) => ({ campo, diferenca_pct })),
      ausentes: [...ausentes],
      origem,
      modelo_versao_id,
    } as ObraSemelhante;
  });
}
