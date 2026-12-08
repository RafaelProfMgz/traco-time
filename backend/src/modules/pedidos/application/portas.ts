import type { TrechoIncerto } from "../domain/incertezas";

export interface TextoDoPedido {
  texto: string;
}

export const TIPOS_DE_AVISO = ["pagina_ilegivel", "ocr_desligado", "ocr_indisponivel", "tabela_duplicada"] as const;
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number];

export interface PaginaLida {
  numero: number;
  texto: string;
  fonte: "nativo" | "ocr";
  confianca: number | null;
}

export interface AvisoDeLeitura {
  tipo: TipoDeAviso;
  pagina: number | null;
  mensagem: string;
}

/** Texto do arquivo e, quando o serviço informa, o texto de cada página e os avisos da leitura. */
export interface LeituraDoArquivo extends TextoDoPedido {
  /** `null`: o serviço não separou páginas (formato sem página ou serviço anterior ao OCR). */
  paginas: PaginaLida[] | null;
  avisos: AvisoDeLeitura[];
}

export interface AudioConvertido {
  /** 16 kHz, 16 bits, mono, little-endian. */
  pcm: Buffer;
  duracao_segundos: number;
}

/** Serviço privado de processamento (`workers/processamento`). */
export interface Processamento {
  /** `extensao` já validada, com ponto (`.pdf`). Lança `ArquivoInvalido` ou `ProcessamentoIndisponivel`. */
  texto(extensao: string, conteudo: Buffer): Promise<LeituraDoArquivo>;
  /** Converte MP3, M4A ou OGG para PCM. `extensao` com ponto (`.mp3`). Lança `ArquivoInvalido` ou `ProcessamentoIndisponivel`. */
  pcm(extensao: string, conteudo: Buffer): Promise<AudioConvertido>;
}

export interface Transcricao {
  texto: string;
  trechos_incertos: TrechoIncerto[];
}

export interface TranscricaoDoPedido extends Transcricao {
  duracao_segundos: number;
}

/** Transcrição de fala em português. Lança `TranscricaoIndisponivel` quando o provedor não responde. */
export interface Transcritor {
  /** `pcm`: 16 kHz, 16 bits, mono, já validado. Texto vazio se não houve fala. */
  transcrever(pcm: Buffer): Promise<Transcricao>;
}

export interface ConfigProcessamento {
  /** Termina em `/`. Ausente: o serviço está indisponível. */
  url?: string;
  timeoutTextoMs: number;
}
