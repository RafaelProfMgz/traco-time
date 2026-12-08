export const FORMATOS_ACEITOS = [".pdf", ".xlsx", ".xls", ".xlsb", ".csv", ".txt", ".md"] as const;
export const TAMANHO_MAXIMO = 10 * 1024 * 1024;
export const TAMANHO_MAXIMO_AUDIO = 10 * 1024 * 1024;

export const DETALHE_INDISPONIVEL = "Serviço temporariamente indisponível";

/** Entrada recusada: a resposta é 422 com `detail` em texto, como no legado. */
export class ArquivoInvalido extends Error {}

/** O serviço de processamento não respondeu ou respondeu algo que não é o contrato. */
export class ProcessamentoIndisponivel extends Error {}

export const DETALHE_TRANSCRICAO_INDISPONIVEL = "Transcrição temporariamente indisponível. Digite o pedido.";

/** O provedor de transcrição não respondeu, estourou o tempo ou não está configurado. */
export class TranscricaoIndisponivel extends ProcessamentoIndisponivel {}

/** Mesma regra de `PurePath(nome).suffix.lower()` do Python. */
export function extensao(nome: string): string {
  const base = nome.split("/").filter((parte) => parte && parte !== ".").pop() ?? "";
  const ponto = base.lastIndexOf(".");
  return ponto > 0 && ponto < base.length - 1 ? base.slice(ponto).toLowerCase() : "";
}

export function validarFormato(nome: string): string {
  const sufixo = extensao(nome);
  if (!(FORMATOS_ACEITOS as readonly string[]).includes(sufixo)) {
    const aceitos = FORMATOS_ACEITOS.map((formato) => formato.slice(1).toUpperCase()).join(", ");
    throw new ArquivoInvalido(`Formato ${sufixo || "desconhecido"} não aceito. Envie ${aceitos}.`);
  }
  return sufixo;
}

export const MENSAGEM_ARQUIVO_GRANDE = "Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto.";
export const MENSAGEM_AUDIO_GRANDE = "Áudio maior que 10 MB. Grave um trecho menor.";

export function validarArquivo(nome: string, bytes: number): string {
  const sufixo = validarFormato(nome);
  if (bytes > TAMANHO_MAXIMO) throw new ArquivoInvalido(MENSAGEM_ARQUIVO_GRANDE);
  return sufixo;
}

export function validarAudio(bytes: number): void {
  if (bytes === 0) throw new ArquivoInvalido("Nenhum áudio recebido.");
  if (bytes > TAMANHO_MAXIMO_AUDIO) throw new ArquivoInvalido(MENSAGEM_AUDIO_GRANDE);
}
