import { ArquivoInvalido } from "./pedido";

export const TAXA_AMOSTRAGEM = 16_000;
export const DURACAO_MAXIMA_S = 5 * 60;
export const BYTES_POR_SEGUNDO = TAXA_AMOSTRAGEM * 2;
export const MAX_BYTES_PCM = DURACAO_MAXIMA_S * BYTES_POR_SEGUNDO;

export const MENSAGEM_WAV_INVALIDO = "Áudio em formato não aceito. Envie WAV PCM de 16 kHz, 16 bits e mono.";
export const MENSAGEM_FORMATO_AUDIO = "Áudio em formato não aceito. Envie WAV PCM de 16 kHz, 16 bits e mono, MP3, M4A ou OGG/Opus.";
export const MENSAGEM_AUDIO_LONGO = "Áudio maior que 5 minutos. Grave um trecho menor.";
export const MENSAGEM_SEM_AUDIO = "Nenhum áudio recebido.";
export const MENSAGEM_SEM_FALA = "Nenhuma fala foi reconhecida. Grave novamente.";

export type FormatoDeAudio = ".wav" | ".mp3" | ".m4a" | ".ogg";

/** Formato pelo conteúdo (assinatura no início do arquivo), nunca pelo nome. Desconhecido lança `ArquivoInvalido`. */
export function formatoDoAudio(audio: Buffer): FormatoDeAudio {
  const inicio = audio.toString("latin1", 0, 12);
  if (inicio.startsWith("RIFF") && inicio.slice(8, 12) === "WAVE") return ".wav";
  if (inicio.startsWith("OggS")) return ".ogg";
  if (inicio.slice(4, 8) === "ftyp") return ".m4a";
  if (inicio.startsWith("ID3") || (audio.length >= 2 && audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)) return ".mp3";
  throw new ArquivoInvalido(MENSAGEM_FORMATO_AUDIO);
}

/** PCM devolvido pelo conversor: aparado em amostras inteiras, sem áudio ou acima de 5 minutos é recusado. */
export function validarPcm(pcm: Buffer): Buffer {
  const amostras = pcm.subarray(0, pcm.length - (pcm.length % 2));
  if (amostras.length === 0) throw new ArquivoInvalido(MENSAGEM_SEM_AUDIO);
  if (amostras.length > MAX_BYTES_PCM) throw new ArquivoInvalido(MENSAGEM_AUDIO_LONGO);
  return amostras;
}

export const duracaoDoPcm = (pcm: Buffer) => pcm.length / BYTES_POR_SEGUNDO;

/** Valida o cabeçalho WAV (PCM, 16 kHz, mono, 16 bits) e devolve só as amostras. */
export function extrairPcm(wav: Buffer): Buffer {
  if (wav.length < 12 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") {
    throw new ArquivoInvalido(MENSAGEM_WAV_INVALIDO);
  }
  let formatoValido = false;
  let posicao = 12;
  while (posicao + 8 <= wav.length) {
    const id = wav.toString("latin1", posicao, posicao + 4);
    const tamanho = wav.readUInt32LE(posicao + 4);
    const inicio = posicao + 8;
    if (id === "fmt ") {
      if (tamanho < 16 || inicio + 16 > wav.length) break;
      formatoValido = wav.readUInt16LE(inicio) === 1 && wav.readUInt16LE(inicio + 2) === 1
        && wav.readUInt32LE(inicio + 4) === TAXA_AMOSTRAGEM && wav.readUInt16LE(inicio + 14) === 16;
      if (!formatoValido) break;
    } else if (id === "data") {
      if (!formatoValido) break;
      const fim = Math.min(inicio + tamanho, wav.length);
      return validarPcm(wav.subarray(inicio, fim));
    }
    posicao = inicio + tamanho + (tamanho % 2);
  }
  throw new ArquivoInvalido(MENSAGEM_WAV_INVALIDO);
}
