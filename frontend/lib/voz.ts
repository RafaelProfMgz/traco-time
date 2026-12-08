import { iniciarGravadorWav, type GravadorWav } from "@/lib/audio-wav";
import { transcreverAudio } from "@/lib/servico";

const IDIOMA = "pt-BR";
const TAMANHO_CABECALHO_WAV = 44;

type EventosDeVoz = {
  aoTranscrever: () => void;
  aoConcluir: (texto: string) => void;
  aoFalhar: (mensagem: string) => void;
};

type ReconhecimentoLocal = {
  lang: string;
  processLocally: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type ConstrutorLocal = {
  new (): ReconhecimentoLocal;
  available?: (opcoes: { langs: string[]; processLocally: boolean }) => Promise<string>;
};

export type CapturaDeVoz = { parar: () => void };

async function tentarCapturaLocal(sinal: AbortSignal, eventos: EventosDeVoz): Promise<CapturaDeVoz | null> {
  const navegador = window as Window & {
    SpeechRecognition?: ConstrutorLocal;
    webkitSpeechRecognition?: ConstrutorLocal;
  };
  const Reconhecimento = navegador.SpeechRecognition ?? navegador.webkitSpeechRecognition;
  if (!Reconhecimento?.available) return null;

  try {
    const estado = await Reconhecimento.available({ langs: [IDIOMA], processLocally: true });
    if (estado !== "available" || sinal.aborted) return null;
    const voz = new Reconhecimento();
    if (!("processLocally" in voz)) return null;
    voz.processLocally = true;
    voz.lang = IDIOMA;
    voz.continuous = true;

    let texto = "";
    let falhou = false;
    const cancelar = () => voz.abort();
    voz.onresult = ({ results }) => {
      texto = Array.from(results, (parte) => parte[0]?.transcript.trim() ?? "").filter(Boolean).join(" ");
    };
    voz.onerror = ({ error }) => {
      falhou = true;
      if (sinal.aborted) return;
      const mensagem = error === "not-allowed" || error === "service-not-allowed"
        ? "Libere o acesso ao microfone para gravar o pedido."
        : error === "no-speech" ? "Nenhuma fala foi reconhecida. Grave novamente."
          : "A transcrição do navegador falhou. Tente gravar novamente.";
      eventos.aoFalhar(mensagem);
    };
    voz.onend = () => {
      sinal.removeEventListener("abort", cancelar);
      if (!sinal.aborted && !falhou) eventos.aoConcluir(texto);
    };
    voz.start();
    sinal.addEventListener("abort", cancelar, { once: true });
    return { parar: () => voz.stop() };
  } catch {
    return null;
  }
}

/** Prefere o reconhecimento no dispositivo. Sem ele, grava WAV PCM de 16 kHz e o TRAÇO transcreve com o Amazon Transcribe. */
export async function iniciarCapturaDeVoz(
  empresa: string,
  sinal: AbortSignal,
  eventos: EventosDeVoz,
): Promise<CapturaDeVoz | null> {
  const local = await tentarCapturaLocal(sinal, eventos);
  if (local || sinal.aborted) return local;

  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
    throw new Error("Este navegador não oferece gravação de áudio. Você pode digitar o pedido.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    throw new Error("Sem acesso ao microfone. Confira a permissão no navegador e tente novamente.");
  }
  const encerrar = () => stream.getTracks().forEach((faixa) => faixa.stop());
  if (sinal.aborted) {
    encerrar();
    return null;
  }

  let gravador: GravadorWav;
  try {
    gravador = await iniciarGravadorWav(stream);
  } catch {
    encerrar();
    throw new Error("Não foi possível iniciar a gravação. Tente novamente.");
  }

  const cancelar = () => {
    gravador.cancelar();
    encerrar();
  };
  sinal.addEventListener("abort", cancelar, { once: true });

  async function concluir() {
    sinal.removeEventListener("abort", cancelar);
    let wav: Blob;
    try {
      wav = await gravador.parar();
    } catch {
      encerrar();
      if (!sinal.aborted) eventos.aoFalhar("A gravação falhou. Tente novamente.");
      return;
    }
    encerrar();
    if (sinal.aborted) return;
    if (wav.size <= TAMANHO_CABECALHO_WAV) {
      eventos.aoFalhar("Nenhum áudio foi gravado. Tente novamente.");
      return;
    }
    eventos.aoTranscrever();
    try {
      const { texto } = await transcreverAudio(empresa, wav);
      if (!sinal.aborted) eventos.aoConcluir(texto);
    } catch (erro) {
      if (!sinal.aborted) eventos.aoFalhar(erro instanceof Error ? erro.message : "Não foi possível transcrever o áudio.");
    }
  }

  let parado = false;
  return {
    parar: () => {
      if (parado) return;
      parado = true;
      void concluir();
    },
  };
}
