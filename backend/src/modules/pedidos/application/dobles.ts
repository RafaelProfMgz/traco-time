import { ArquivoInvalido, ProcessamentoIndisponivel, TranscricaoIndisponivel } from "../domain/pedido";
import type { TrechoIncerto } from "../domain/incertezas";
export { montarWav } from "../domain/wav.dobles";
import type { AudioConvertido, Processamento, Transcricao, Transcritor } from "./portas";

/** Conversor falso: devolve o PCM programado ou falha; registra a extensão recebida. */
export function processamentoFalso(pcm: AudioConvertido | Error = { pcm: Buffer.alloc(3200, 1), duracao_segundos: 0.1 }) {
  const convertidos: string[] = [];
  const processamento: Processamento = {
    texto: async () => ({ texto: "lido", paginas: null, avisos: [] }),
    pcm: async (extensao) => {
      convertidos.push(extensao);
      if (pcm instanceof Error) throw pcm;
      return pcm;
    },
  };
  return Object.assign(processamento, { convertidos });
}

export const conversorRecusando = (mensagem: string) => processamentoFalso(new ArquivoInvalido(mensagem));
export const conversorIndisponivel = () => processamentoFalso(new ProcessamentoIndisponivel());

export function transcritorFalso(resposta: string | Transcricao | Error = "falado", trechos: TrechoIncerto[] = []) {
  const chamadas: Buffer[] = [];
  const transcritor: Transcritor = {
    transcrever: async (pcm) => {
      chamadas.push(pcm);
      if (resposta instanceof Error) throw resposta;
      return typeof resposta === "string" ? { texto: resposta, trechos_incertos: trechos } : resposta;
    },
  };
  return { chamadas, transcritor };
}

export const transcritorIndisponivel = () => transcritorFalso(new TranscricaoIndisponivel());
