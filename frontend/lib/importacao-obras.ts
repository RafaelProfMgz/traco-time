import { chamarApi } from "@/lib/api";
import type { OpcoesDeLeitura, LeituraDePlanilha } from "@/lib/importacao";

const BASE = "/obras/importacoes";
export const MAX_ARQUIVOS_OBRA = 5;

export const SITUACOES_OBRA = {
  planejada: "Planejada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
} as const;

type ArquivoObra = { nome_arquivo: string; sha256: string; tamanho_bytes: number };
type MapeamentoObra = Record<string, number | null>;

export type OpcoesDaObra = OpcoesDeLeitura & { convencao_decimal?: "virgula" | "ponto"; mapeamento?: MapeamentoObra };
export type LeituraObra = ArquivoObra & OpcoesDaObra;

export type PreviaObra = Omit<LeituraDePlanilha, "campos" | "cabecalhos" | "mapeamento"> & {
  campos: { campo: string; rotulo: string; obrigatorio: boolean }[];
  cabecalhos: (string | null)[];
  mapeamento: MapeamentoObra;
  erros_mapeamento: { campo: string; mensagem: string }[];
  total_com_erro: number;
  total_com_alerta: number;
  linhas_com_erro: { numero: number; mensagens: string[] }[];
  linhas_com_alerta: { numero: number; mensagens: string[] }[];
};

export type PedidoImportacaoObra = {
  nome: string;
  tipologia?: string;
  status: keyof typeof SITUACOES_OBRA;
  arquivos: (LeituraObra & { disciplina?: string; revisao?: string; ignorar_linhas_com_erro: boolean })[];
  incluir_alertas: boolean;
  justificativa?: string;
};

export type ObraImportada = {
  obra_id: number;
  reaproveitada: boolean;
  arquivos: { documento_id: number; aba: string; aprovadas: number; pendentes: number }[];
};

export async function enviarPlanilhaDaObra(empresa: string, arquivo: File): Promise<ArquivoObra> {
  const hash = await crypto.subtle.digest("SHA-256", await arquivo.arrayBuffer());
  const dados = {
    nome_arquivo: arquivo.name,
    sha256: Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    tamanho_bytes: arquivo.size,
  };
  const { upload_url, headers } = await chamarApi<{ upload_url: string | null; headers: Record<string, string> }>(
    empresa, `${BASE}/envio`, "POST", dados,
  );
  if (upload_url) {
    const resposta = await fetch(upload_url, { method: "PUT", headers, body: arquivo, credentials: "omit" });
    // Outro envio pode ter concluído primeiro. A prévia verifica o conteúdo pelo hash.
    if (!resposta.ok && resposta.status !== 412) {
      throw new Error("Não foi possível enviar a planilha. Tente novamente.");
    }
  }
  return dados;
}

export function preverImportacaoObra(empresa: string, leitura: LeituraObra) {
  return chamarApi<PreviaObra>(empresa, `${BASE}/previa`, "POST", leitura);
}

export function confirmarImportacaoObra(empresa: string, pedido: PedidoImportacaoObra) {
  return chamarApi<ObraImportada>(empresa, `${BASE}/confirmacao`, "POST", pedido);
}
