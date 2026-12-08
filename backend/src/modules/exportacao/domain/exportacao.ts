export const PERMISSAO_EXPORTAR = "projeto:ver";

export const FORMATOS = ["xlsx", "csv"] as const;
export type Formato = (typeof FORMATOS)[number];

export const MAXIMO_ITENS = 5000;
export const MAXIMO_JUSTIFICATIVA = 500;
export const ID_ITEM = /^[1-9]\d{0,17}$/;

/** Layout da aba de importação da planilha orçamentária, na ordem das colunas. */
export const CABECALHO = [
  "Valor", "Unidade", "Obra", "Arquivo", "Revisão", "Página", "Status de validação", "Justificativa",
] as const;

export const ABA_IMPORTACAO = "Importação";

const ROTULO_STATUS: Record<string, string> = { aprovado: "Aprovado", corrigido: "Corrigido" };

/** Item revisado como o Postgres o confirma. `valor` é o decimal em texto, com a escala do campo. */
export interface ReferenciaRevisada {
  id: string;
  valor: string | null;
  unidade: string | null;
  obra: string;
  arquivo: string;
  revisao: string | null;
  aba: string;
  linha: number;
  status: string;
}

export interface ItemSolicitado {
  id: string;
  justificativa: string | null;
}

export interface ArquivoExportado {
  nome: string;
  tipo: string;
  corpo: Buffer;
}

export type Linha = readonly string[];

/** Ausência fica em branco: nunca vira zero. A origem do item numa planilha é a aba e a linha. */
export function linhaDe(referencia: ReferenciaRevisada, justificativa: string | null): Linha {
  return [
    referencia.valor ?? "",
    referencia.unidade ?? "",
    referencia.obra,
    referencia.arquivo,
    referencia.revisao ?? "",
    `${referencia.aba}, linha ${referencia.linha}`,
    ROTULO_STATUS[referencia.status] ?? referencia.status,
    justificativa ?? "",
  ];
}

/** Índices das colunas com texto livre, que a planilha pode tomar por fórmula. */
const COLUNAS_DE_TEXTO = new Set([1, 2, 3, 4, 5, 7]);
const INICIO_DE_FORMULA = /^(?:[\t\r]|[\s\uFEFF]*[=+\-@])/;

function celulaCsv(valor: string, textoLivre: boolean): string {
  const seguro = textoLivre && INICIO_DE_FORMULA.test(valor) ? `'${valor}` : valor;
  return /[;"\r\n]/.test(seguro) ? `"${seguro.replaceAll("\"", "\"\"")}"` : seguro;
}

/** UTF-8 com BOM e `;` para abrir direto no Excel em português. Célula de texto livre que pareça fórmula ganha `'`. */
export function csvDe(linhas: readonly Linha[], textoLivre: (coluna: number) => boolean = () => true): Buffer {
  const texto = linhas
    .map((linha) => linha.map((valor, coluna) => celulaCsv(valor, textoLivre(coluna))).join(";"))
    .join("\r\n");
  return Buffer.from(`\uFEFF${texto}\r\n`, "utf8");
}

export const gerarCsv = (linhas: readonly Linha[]): Buffer => csvDe([CABECALHO, ...linhas], (coluna) => COLUNAS_DE_TEXTO.has(coluna));

export class ReferenciasNaoEncontradas extends Error {
  constructor(readonly ids: string[]) {
    super(`Referência não encontrada ou ainda não revisada: ${ids.join(", ")}`);
  }
}
