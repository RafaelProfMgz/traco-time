export interface TrechoIncerto {
  texto: string;
  inicio_s: number;
  fim_s: number;
  motivo: "numero_ambiguo" | "baixa_confianca";
}

/** Palavra reconhecida, com o tempo no áudio e a confiança quando o provedor informa. */
export interface PalavraReconhecida {
  texto: string;
  inicio_s?: number;
  fim_s?: number;
  confianca?: number;
}

/**
 * Abaixo disto a palavra vai para conferência.
 * shortcut: limiar fixo escolhido sem medição; calibrar com os áudios do piloto (E6) e tornar configurável se variar por empresa.
 */
export const CONFIANCA_MINIMA = 0.6;

/** Pares que soam parecidos em pt-BR ("quinze" e "cinquenta"): qualquer um deles pede confirmação. */
const PARES_AMBIGUOS: [string[], string][] = [
  [["treze"], "trinta"],
  [["catorze", "quatorze"], "quarenta"],
  [["quinze"], "cinquenta"],
  [["dezesseis", "dezasseis"], "sessenta"],
  [["dezessete", "dezassete"], "setenta"],
  [["dezoito"], "oitenta"],
  [["dezenove", "dezanove"], "noventa"],
];
const AMBIGUOS = new Set([
  ...PARES_AMBIGUOS.flatMap(([dezena, vintena]) => [...dezena, vintena]),
  ...[13, 14, 15, 16, 17, 18, 19, 30, 40, 50, 60, 70, 80, 90].map(String),
]);

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const nucleo = (texto: string) => semAcento(texto).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const tempo = (valor: number | undefined): valor is number => typeof valor === "number" && Number.isFinite(valor) && valor >= 0;

/** Números falados que se confundem e palavras de baixa confiança. Palavra sem tempo no áudio não vira trecho. */
export function trechosIncertos(palavras: PalavraReconhecida[]): TrechoIncerto[] {
  return palavras.flatMap(({ texto, inicio_s, fim_s, confianca }): TrechoIncerto[] => {
    if (!tempo(inicio_s) || !tempo(fim_s) || !texto.trim()) return [];
    const local = { texto: texto.trim(), inicio_s, fim_s };
    if (AMBIGUOS.has(nucleo(texto))) return [{ ...local, motivo: "numero_ambiguo" }];
    if (typeof confianca === "number" && confianca < CONFIANCA_MINIMA) return [{ ...local, motivo: "baixa_confianca" }];
    return [];
  });
}
