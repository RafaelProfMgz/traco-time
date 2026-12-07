export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type Uf = (typeof UFS)[number];

export const REGIMES = ["desonerado", "nao_desonerado"] as const;
export type Regime = (typeof REGIMES)[number];

export const TIPOS = ["insumo", "composicao"] as const;
export type TipoSinapi = (typeof TIPOS)[number];

export const LIMITE_PADRAO = 20;
export const LIMITE_MAXIMO = 50;
export const TERMOS_MAXIMOS = 10;
export const TAMANHO_TEXTO_MAXIMO = 200;

const MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
const CODIGO = /^\d{1,20}$/;

/** Mês, UF e regime de uma importação. `mes` é `AAAA-MM`. */
export interface Referencia {
  uf: Uf;
  mes: string;
  regime: Regime;
  arquivo: string;
  importado_em: string;
}

export interface Insumo {
  tipo: "insumo";
  codigo: string;
  descricao: string;
  unidade: string | null;
  classificacao: string | null;
  origem_preco: string | null;
  preco: string | null;
}

export interface Composicao {
  tipo: "composicao";
  codigo: string;
  descricao: string;
  unidade: string | null;
  grupo: string | null;
  situacao: string | null;
  custo: string | null;
  percentual_as: string | null;
}

export type ItemSinapi = Insumo | Composicao;

/** Item da composição: um insumo ou uma composição filha, com o preço da mesma referência. */
export interface ItemComposicao {
  ordem: number;
  tipo: TipoSinapi;
  codigo: string;
  descricao: string | null;
  unidade: string | null;
  coeficiente: string | null;
  preco_unitario: string | null;
}

export interface ComposicaoAberta {
  referencia: Referencia;
  composicao: Composicao;
  itens: ItemComposicao[];
}

export interface ResultadoBusca {
  referencia: Referencia;
  itens: ItemSinapi[];
}

export interface ParametrosReferencia {
  uf: string;
  regime: string;
  /** `AAAA-MM`; sem ele vale o mês mais recente importado para a UF e o regime. */
  mes?: string;
}

export interface ParametrosBusca extends ParametrosReferencia {
  tipo: string;
  texto?: string;
  codigo?: string;
  limite?: number;
}

export interface ParametrosComposicao extends ParametrosReferencia {
  codigo: string;
}

export interface ParametrosCodigos {
  uf: string;
  regime: string;
  /** `AAAA-MM`: vale a referência mais recente com mês até ele, nunca uma posterior. */
  ate: string;
  codigos: string[];
}

export const CODIGOS_MAXIMOS = 1000;

export interface ReferenciaValida {
  uf: Uf;
  regime: Regime;
  mes: string | null;
}

export type Criterio = { codigo: string } | { termos: string[] };

export interface BuscaValida {
  referencia: ReferenciaValida;
  tipo: TipoSinapi;
  criterio: Criterio;
  limite: number;
}

export class ParametroSinapiInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ParametroSinapiInvalido";
  }
}

/** Não há importação para a UF e o regime (ou para o mês pedido). Nunca troca de UF, mês ou regime em silêncio. */
export class ReferenciaSinapiAusente extends Error {
  constructor(readonly uf: Uf, readonly regime: Regime, readonly mes: string | null) {
    super(`Não há referência SINAPI importada para ${uf}, ${mes ?? "nenhum mês"}, regime ${regime}`);
    this.name = "ReferenciaSinapiAusente";
  }
}

export function ehUf(valor: string): valor is Uf {
  return (UFS as readonly string[]).includes(valor);
}

export function ehRegime(valor: string): valor is Regime {
  return (REGIMES as readonly string[]).includes(valor);
}

/** `AAAA-MM` válido, ou null. */
export function mesValido(valor: string): string | null {
  const m = MES.exec(valor);
  if (!m || Number(m[1]) < 1900) return null;
  return valor;
}

/** Código SINAPI sem zeros à esquerda (`00001379` e `1379` são o mesmo insumo). */
export function normalizarCodigo(valor: string): string | null {
  const limpo = valor.trim();
  if (!CODIGO.test(limpo)) return null;
  const sem = limpo.replace(/^0+/, "");
  return sem === "" ? null : sem;
}

/** Palavras da busca, sem acento e em minúsculas, na mesma forma de `public.sinapi_normalizar`. */
export function termosDe(texto: string): string[] {
  const vistos = new Set<string>();
  for (const parte of texto.toLowerCase().split(/[\s,;]+/)) {
    const termo = parte.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (termo) vistos.add(termo);
  }
  return [...vistos];
}

export function validarReferencia(p: ParametrosReferencia): ReferenciaValida {
  const uf = typeof p.uf === "string" ? p.uf.trim().toUpperCase() : "";
  if (!ehUf(uf)) throw new ParametroSinapiInvalido("UF inválida");
  const regime = typeof p.regime === "string" ? p.regime.trim() : "";
  if (!ehRegime(regime)) throw new ParametroSinapiInvalido("Regime deve ser desonerado ou nao_desonerado");
  if (p.mes === undefined) return { uf, regime, mes: null };
  const mes = typeof p.mes === "string" ? mesValido(p.mes.trim()) : null;
  if (!mes) throw new ParametroSinapiInvalido("Mês deve estar no formato AAAA-MM");
  return { uf, regime, mes };
}

export function validarBusca(p: ParametrosBusca): BuscaValida {
  const referencia = validarReferencia(p);
  if (!(TIPOS as readonly string[]).includes(p.tipo)) throw new ParametroSinapiInvalido("Tipo deve ser insumo ou composicao");
  const tipo = p.tipo as TipoSinapi;
  const limite = p.limite ?? LIMITE_PADRAO;
  if (!Number.isInteger(limite) || limite < 1 || limite > LIMITE_MAXIMO) {
    throw new ParametroSinapiInvalido(`Limite deve ser um inteiro de 1 a ${LIMITE_MAXIMO}`);
  }
  const temTexto = p.texto !== undefined;
  const temCodigo = p.codigo !== undefined;
  if (temTexto === temCodigo) throw new ParametroSinapiInvalido("Informe texto ou código, um dos dois");
  if (temCodigo) {
    const codigo = typeof p.codigo === "string" ? normalizarCodigo(p.codigo) : null;
    if (!codigo) throw new ParametroSinapiInvalido("Código SINAPI deve ter só dígitos");
    return { referencia, tipo, criterio: { codigo }, limite };
  }
  const texto = typeof p.texto === "string" ? p.texto : "";
  if (texto.length > TAMANHO_TEXTO_MAXIMO) throw new ParametroSinapiInvalido(`Texto com mais de ${TAMANHO_TEXTO_MAXIMO} caracteres`);
  const termos = termosDe(texto);
  if (!termos.length) throw new ParametroSinapiInvalido("Texto da busca vazio");
  if (termos.length > TERMOS_MAXIMOS) throw new ParametroSinapiInvalido(`Texto com mais de ${TERMOS_MAXIMOS} palavras`);
  return { referencia, tipo, criterio: { termos }, limite };
}

export function validarCodigos(p: ParametrosCodigos): { uf: Uf; regime: Regime; ate: string; codigos: string[] } {
  const { uf, regime, mes } = validarReferencia({ uf: p.uf, regime: p.regime, mes: p.ate });
  if (!Array.isArray(p.codigos) || p.codigos.length > CODIGOS_MAXIMOS) {
    throw new ParametroSinapiInvalido(`Informe até ${CODIGOS_MAXIMOS} códigos`);
  }
  const codigos = new Set<string>();
  for (const bruto of p.codigos) {
    const codigo = typeof bruto === "string" ? normalizarCodigo(bruto) : null;
    if (!codigo) throw new ParametroSinapiInvalido("Código SINAPI deve ter só dígitos");
    codigos.add(codigo);
  }
  return { uf, regime, ate: mes!, codigos: [...codigos] };
}

export function validarComposicao(p: ParametrosComposicao): { referencia: ReferenciaValida; codigo: string } {
  const referencia = validarReferencia(p);
  const codigo = typeof p.codigo === "string" ? normalizarCodigo(p.codigo) : null;
  if (!codigo) throw new ParametroSinapiInvalido("Código SINAPI deve ter só dígitos");
  return { referencia, codigo };
}
