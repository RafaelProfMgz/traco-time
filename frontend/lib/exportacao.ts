import { baixarArquivo } from "@/lib/api";
import type { Material } from "@/lib/tipos";

export type FormatoDeExportacao = "xlsx" | "csv";

export const MAXIMO_JUSTIFICATIVA = 500;
export const MAXIMO_ITENS_EXPORTADOS = 5000;

/** Ids dos itens de planilha por trás dos materiais, sem repetir e na ordem em que aparecem. */
export function idsDosItens(materiais: Material[]): string[] {
  const ids = new Set<string>();
  for (const material of materiais) {
    for (const uso of material.usos) if (uso.origem.itemId) ids.add(uso.origem.itemId);
  }
  return [...ids];
}

export function nomeDoArquivo(formato: FormatoDeExportacao, data = new Date()): string {
  const dia = [data.getFullYear(), data.getMonth() + 1, data.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return `referencias-${dia}.${formato}`;
}

/** Pede o arquivo à API (`POST /exportacao/referencias`) e o entrega ao navegador. */
export async function exportarReferencias(
  empresa: string,
  ids: string[],
  justificativa: string,
  formato: FormatoDeExportacao,
): Promise<void> {
  const texto = justificativa.trim();
  const arquivo = await baixarArquivo(empresa, "/exportacao/referencias", {
    formato,
    itens: ids.map((id) => ({ id, justificativa: texto || null })),
  });
  entregarArquivo(arquivo, nomeDoArquivo(formato));
}

/** Entrega ao navegador um arquivo recebido da API, com o nome sugerido. */
export function entregarArquivo(arquivo: Blob, nome: string) {
  const endereco = URL.createObjectURL(arquivo);
  const ancora = document.createElement("a");
  ancora.href = endereco;
  ancora.download = nome;
  document.body.append(ancora);
  ancora.click();
  ancora.remove();
  setTimeout(() => URL.revokeObjectURL(endereco), 1000);
}
