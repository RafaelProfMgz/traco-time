import { distancia, type Ponto } from "./geometria";

/** Um ponto do PDF mede 1/72 polegada = 0,3527… mm no papel. */
export const METROS_POR_PONTO_NO_PAPEL = 0.0254 / 72;

/**
 * Quantos metros reais vale uma unidade do desenho (ponto do PDF).
 * Só existe depois que o usuário calibra: o TRAÇO nunca presume escala.
 */
export type Escala = {
  metrosPorUnidade: number;
  /** Os dois cliques da calibração e o valor real informado, para a medição guardar a origem. */
  referencia: { a: Ponto; b: Ponto; metros: number };
};

/** Calibra pela distância entre dois pontos e o valor real da cota. Pontos iguais ou valor inválido dão `null`. */
export function calibrar(a: Ponto, b: Ponto, metros: number): Escala | null {
  const unidades = distancia(a, b);
  if (!(unidades > 0) || !(metros > 0) || !Number.isFinite(metros)) return null;
  return { metrosPorUnidade: metros / unidades, referencia: { a, b, metros } };
}

/**
 * Lê uma escala declarada ("1:100", "1/50", "ESC. 1:75") e devolve o denominador.
 * Serve só para conferir a calibração: nunca substitui a escala calibrada.
 */
export function denominadorDeclarado(texto: string): number | null {
  const achado = /(?:^|[^\d])1\s*[:/]\s*(\d{1,5})(?!\d)/.exec(texto);
  if (!achado) return null;
  const n = Number(achado[1]);
  return n > 0 ? n : null;
}

/** Metros por ponto do PDF de uma escala declarada 1:n, supondo a prancha impressa no tamanho original. */
export const metrosPorUnidadeDeclarada = (denominador: number) => METROS_POR_PONTO_NO_PAPEL * denominador;

/**
 * Diferença relativa entre a escala calibrada e a declarada (0,1 = 10%).
 * Prancha reduzida ao exportar ("ajustar à página") é a causa mais comum; o alerta pede conferência, não corrige.
 */
export function divergencia(escala: Escala, denominador: number): number {
  const declarada = metrosPorUnidadeDeclarada(denominador);
  return Math.abs(escala.metrosPorUnidade - declarada) / declarada;
}

export const LIMITE_DIVERGENCIA = 0.02;

export const emMetros = (unidades: number, escala: Escala) => unidades * escala.metrosPorUnidade;
export const emMetrosQuadrados = (unidades2: number, escala: Escala) => unidades2 * escala.metrosPorUnidade ** 2;

/**
 * Lê o valor digitado para a cota da calibração. Aceita vírgula decimal e as unidades m, cm e mm
 * ("12,5", "12,5 m", "1250 cm", "12500mm"). Sem unidade, entende metros. Inválido dá `null`.
 */
export function lerComprimento(texto: string): number | null {
  const achado = /^\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m)?\s*$/i.exec(texto);
  if (!achado) return null;
  const valor = Number(achado[1].replace(",", "."));
  const fator = { mm: 0.001, cm: 0.01, m: 1 }[(achado[2] ?? "m").toLowerCase() as "mm" | "cm" | "m"];
  const metros = valor * fator;
  return metros > 0 ? metros : null;
}
