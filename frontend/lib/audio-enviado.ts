export const FORMATOS_DE_AUDIO = [".mp3", ".m4a", ".ogg", ".opus"];
export const TIPOS_DE_AUDIO = ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/ogg", "audio/opus"];
export const TAMANHO_MAXIMO_AUDIO = 10 * 1024 * 1024;
export const DURACAO_MAXIMA_AUDIO_S = 5 * 60;

export type TrechoIncerto = { texto: string; inicio_s: number; fim_s: number; motivo: string };

const MOTIVOS_DE_INCERTEZA: Record<string, string> = {
  numero_ambiguo: "número que pode ter sido ouvido errado",
  baixa_confianca: "palavra pouco clara no áudio",
};

export const rotuloDaIncerteza = (motivo: string) => MOTIVOS_DE_INCERTEZA[motivo] ?? motivo;

export type Transcricao = { texto: string; duracao_segundos?: number; trechos_incertos?: TrechoIncerto[] };

/** Trecho incerto ainda presente no texto, com o que vem antes e depois para a pessoa reconhecer onde está. */
export type TrechoDestacado = { trecho: TrechoIncerto; indice: number; antes: string; marcado: string; depois: string };

export function formatarDuracao(segundos: number) {
  const total = Math.max(0, Math.round(segundos));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Barra formato e tamanho antes do envio. A duração é conferida depois, quando o navegador consegue ler o arquivo. */
export function validarArquivoDeAudio(arquivo: { name: string; size: number }): string | null {
  const ponto = arquivo.name.lastIndexOf(".");
  const ext = ponto >= 0 ? arquivo.name.slice(ponto).toLowerCase() : "";
  if (!FORMATOS_DE_AUDIO.includes(ext)) {
    return `Formato ${ext || "desconhecido"} não aceito. Envie um áudio MP3, M4A, OGG ou Opus.`;
  }
  if (arquivo.size === 0) return "O arquivo de áudio está vazio.";
  if (arquivo.size > TAMANHO_MAXIMO_AUDIO) return "O áudio tem mais de 10 MB. Envie um arquivo menor.";
  return null;
}

/** `null` quando o navegador não leu a duração: a API confere o limite do mesmo jeito. */
export function validarDuracaoDoAudio(segundos: number | null): string | null {
  if (segundos === null || !Number.isFinite(segundos)) return null;
  if (segundos > DURACAO_MAXIMA_AUDIO_S) {
    return `O áudio tem ${formatarDuracao(segundos)}. Envie um áudio de até 5 minutos.`;
  }
  return null;
}

export function mensagemDoErroDeAudio(status: number | undefined, mensagem: string) {
  if (status === 503) return "A transcrição está fora do ar agora. Tente de novo em alguns minutos ou digite o pedido.";
  if (status === 422) return mensagem || "Não foi possível ler este áudio. Envie um MP3, M4A, OGG ou Opus de até 5 minutos.";
  return mensagem || "Não foi possível transcrever o áudio.";
}

/**
 * Localiza no texto atual cada trecho incerto ainda não confirmado. Trecho que a pessoa já apagou ou
 * reescreveu some da lista. Repetições do mesmo texto são procuradas em ordem, uma por trecho.
 */
export function destacarTrechos(
  texto: string,
  trechos: readonly TrechoIncerto[],
  confirmados: ReadonlySet<number> = new Set(),
  folga = 30,
): TrechoDestacado[] {
  const minusculo = texto.toLocaleLowerCase("pt-BR");
  const proximaBusca = new Map<string, number>();
  const destacados: TrechoDestacado[] = [];
  trechos.forEach((trecho, indice) => {
    const alvo = trecho.texto.trim().toLocaleLowerCase("pt-BR");
    if (!alvo) return;
    const posicao = minusculo.indexOf(alvo, proximaBusca.get(alvo) ?? 0);
    if (posicao < 0) return;
    proximaBusca.set(alvo, posicao + alvo.length);
    if (confirmados.has(indice)) return;
    const fim = posicao + alvo.length;
    const inicio = Math.max(0, posicao - folga);
    const final = Math.min(texto.length, fim + folga);
    destacados.push({
      trecho,
      indice,
      antes: `${inicio > 0 ? "…" : ""}${texto.slice(inicio, posicao)}`,
      marcado: texto.slice(posicao, fim),
      depois: `${texto.slice(fim, final)}${final < texto.length ? "…" : ""}`,
    });
  });
  return destacados;
}

/** Duração lida pelo próprio navegador. Formato que ele não toca (Opus no Safari antigo) devolve `null`. */
export function lerDuracaoDoAudio(arquivo: Blob, sinal: AbortSignal, limiteMs = 5000): Promise<number | null> {
  return new Promise((resolver) => {
    if (sinal.aborted) return resolver(null);
    const url = URL.createObjectURL(arquivo);
    const audio = new Audio();
    const terminar = (duracao: number | null) => {
      clearTimeout(relogio);
      sinal.removeEventListener("abort", cancelar);
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolver(duracao !== null && Number.isFinite(duracao) && duracao > 0 ? duracao : null);
    };
    const cancelar = () => terminar(null);
    const relogio = setTimeout(cancelar, limiteMs);
    sinal.addEventListener("abort", cancelar, { once: true });
    audio.preload = "metadata";
    audio.onloadedmetadata = () => terminar(audio.duration);
    audio.onerror = cancelar;
    audio.src = url;
  });
}
