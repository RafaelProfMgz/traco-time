import { duracaoDoPcm, extrairPcm, formatoDoAudio, MENSAGEM_AUDIO_LONGO, MENSAGEM_SEM_FALA, DURACAO_MAXIMA_S, validarPcm } from "../domain/audio";
import { ArquivoInvalido, validarArquivo, validarAudio } from "../domain/pedido";
import type { AudioConvertido, LeituraDoArquivo, Processamento, TranscricaoDoPedido, Transcritor } from "./portas";

export class PedidosService {
  constructor(private readonly processamento: Processamento, private readonly transcritor: Transcritor) {}

  lerArquivo(nome: string, conteudo: Buffer): Promise<LeituraDoArquivo> {
    const extensao = validarArquivo(nome, conteudo.length);
    return this.processamento.texto(extensao, conteudo);
  }

  /** WAV PCM 16 kHz mono vai direto ao transcritor; MP3, M4A e OGG passam antes pelo conversor do serviço de processamento. */
  async transcrever(conteudo: Buffer): Promise<TranscricaoDoPedido> {
    validarAudio(conteudo.length);
    const { pcm, duracao_segundos } = await this.pcm(conteudo);
    const { texto, trechos_incertos } = await this.transcritor.transcrever(pcm);
    const limpo = texto.trim();
    if (!limpo) throw new ArquivoInvalido(MENSAGEM_SEM_FALA);
    return { texto: limpo, duracao_segundos: Math.round(duracao_segundos * 100) / 100, trechos_incertos };
  }

  private async pcm(conteudo: Buffer): Promise<AudioConvertido> {
    const formato = formatoDoAudio(conteudo);
    if (formato === ".wav") {
      const pcm = extrairPcm(conteudo);
      return { pcm, duracao_segundos: duracaoDoPcm(pcm) };
    }
    const convertido = await this.processamento.pcm(formato, conteudo);
    if (convertido.duracao_segundos > DURACAO_MAXIMA_S) throw new ArquivoInvalido(MENSAGEM_AUDIO_LONGO);
    return { pcm: validarPcm(convertido.pcm), duracao_segundos: convertido.duracao_segundos };
  }
}
