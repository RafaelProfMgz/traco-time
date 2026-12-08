import assert from "node:assert/strict";
import { test } from "node:test";
import type { StartStreamTranscriptionCommand } from "@aws-sdk/client-transcribe-streaming";
import { TranscricaoIndisponivel } from "../domain/pedido";
import { BYTES_POR_BLOCO, TranscribeStreaming, type ClienteTranscribe } from "./transcribe-streaming";

const CONFIG = { region: "us-east-1", timeoutMs: 5000, ritmo: Infinity };

type Item = { Content?: string; StartTime?: number; EndTime?: number; Confidence?: number; Type?: string };
type Resultados = Array<{ IsPartial?: boolean; Alternatives?: Array<{ Transcript?: string; Items?: Item[] }> }>;

function cliente(eventos: Resultados[] | Error) {
  const enviados: Array<{ comando: StartStreamTranscriptionCommand; sinal: AbortSignal; blocos: Uint8Array[] }> = [];
  const falso: ClienteTranscribe = {
    send: async (comando, { abortSignal }) => {
      const registro = { comando, sinal: abortSignal, blocos: [] as Uint8Array[] };
      enviados.push(registro);
      if (eventos instanceof Error) throw eventos;
      for await (const evento of comando.input.AudioStream ?? []) {
        const chunk = (evento as { AudioEvent?: { AudioChunk?: Uint8Array } }).AudioEvent?.AudioChunk;
        if (chunk) registro.blocos.push(chunk);
      }
      if (abortSignal.aborted) throw abortSignal.reason;
      return {
        TranscriptResultStream: (async function* () {
          for (const Results of eventos) yield { TranscriptEvent: { Transcript: { Results } } };
        })(),
      };
    },
  };
  return { enviados, falso };
}

test("envia PCM pt-BR de 16 kHz em blocos de 100 ms e junta só os resultados finais", async () => {
  const { enviados, falso } = cliente([
    [{ IsPartial: true, Alternatives: [{ Transcript: "silo" }] }],
    [{ IsPartial: false, Alternatives: [{ Transcript: " Silo metálico" }] }],
    [{ IsPartial: false, Alternatives: [{ Transcript: "de 700 metros." }] }, { IsPartial: false, Alternatives: [{ Transcript: "" }] }],
  ]);
  const pcm = Buffer.alloc(BYTES_POR_BLOCO * 2 + 10, 7);
  const resposta = await new TranscribeStreaming(CONFIG, falso).transcrever(pcm);

  assert.deepEqual(resposta, { texto: "Silo metálico de 700 metros.", trechos_incertos: [] });
  const [{ comando, sinal, blocos }] = enviados;
  assert.deepEqual(
    [comando.input.LanguageCode, comando.input.MediaEncoding, comando.input.MediaSampleRateHertz],
    ["pt-BR", "pcm", 16_000],
  );
  assert.equal(BYTES_POR_BLOCO, 3200);
  assert.deepEqual(blocos.map((bloco) => bloco.length), [BYTES_POR_BLOCO, BYTES_POR_BLOCO, 10]);
  assert.deepEqual(Buffer.concat(blocos), pcm);
  assert.equal(sinal.aborted, false);
});

test("sem resultados finais devolve texto vazio para a regra de domínio decidir", async () => {
  const { falso } = cliente([[{ IsPartial: true, Alternatives: [{ Transcript: "a" }] }], []]);
  assert.deepEqual(await new TranscribeStreaming(CONFIG, falso).transcrever(Buffer.alloc(100)), { texto: "", trechos_incertos: [] });
});

test("palavras finais com tempo viram trechos incertos; parciais e pontuação ficam de fora", async () => {
  const { falso } = cliente([
    [{ IsPartial: true, Alternatives: [{ Transcript: "laje de quinze", Items: [{ Content: "quinze", StartTime: 0.6, EndTime: 1, Type: "pronunciation" }] }] }],
    [{
      IsPartial: false,
      Alternatives: [{
        Transcript: "Laje de cinquenta centímetros.",
        Items: [
          { Content: "Laje", StartTime: 0, EndTime: 0.4, Confidence: 0.99, Type: "pronunciation" },
          { Content: "de", StartTime: 0.4, EndTime: 0.5, Confidence: 0.98, Type: "pronunciation" },
          { Content: "cinquenta", StartTime: 0.5, EndTime: 1.1, Confidence: 0.91, Type: "pronunciation" },
          { Content: "centímetros", StartTime: 1.1, EndTime: 1.8, Confidence: 0.42, Type: "pronunciation" },
          { Content: ".", Confidence: 0, Type: "punctuation" },
        ],
      }],
    }],
  ]);
  const resposta = await new TranscribeStreaming(CONFIG, falso).transcrever(Buffer.alloc(100));
  assert.deepEqual(resposta, {
    texto: "Laje de cinquenta centímetros.",
    trechos_incertos: [
      { texto: "cinquenta", inicio_s: 0.5, fim_s: 1.1, motivo: "numero_ambiguo" },
      { texto: "centímetros", inicio_s: 1.1, fim_s: 1.8, motivo: "baixa_confianca" },
    ],
  });
});

test("falha do SDK vira TranscricaoIndisponivel sem expor a causa", async () => {
  const { falso } = cliente(Object.assign(new Error("token secreto expirado"), { name: "ExpiredTokenException" }));
  await assert.rejects(new TranscribeStreaming(CONFIG, falso).transcrever(Buffer.alloc(100)), (erro) =>
    erro instanceof TranscricaoIndisponivel && erro.message === "");
});

test("erro no meio do fluxo de resultados também é indisponibilidade", async () => {
  const falso: ClienteTranscribe = {
    send: async () => ({
      TranscriptResultStream: (async function* () {
        yield { TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: "a" }] }] } } };
        throw new Error("conexão encerrada");
      })(),
    }),
  };
  await assert.rejects(new TranscribeStreaming(CONFIG, falso).transcrever(Buffer.alloc(100)), TranscricaoIndisponivel);
});

test("o prazo configurado aborta a chamada", async () => {
  const falso: ClienteTranscribe = {
    send: (_comando, { abortSignal }) => new Promise((_ok, falhar) => {
      abortSignal.addEventListener("abort", () => falhar(abortSignal.reason), { once: true });
    }),
  };
  await assert.rejects(
    new TranscribeStreaming({ ...CONFIG, timeoutMs: 20 }, falso).transcrever(Buffer.alloc(100)),
    TranscricaoIndisponivel,
  );
});

test("envia no ritmo do áudio: 4 blocos de 100 ms levam ao menos 250 ms", async () => {
  const { falso } = cliente([]);
  const inicio = performance.now();
  await new TranscribeStreaming({ ...CONFIG, ritmo: 1 }, falso).transcrever(Buffer.alloc(BYTES_POR_BLOCO * 4));
  assert.ok(performance.now() - inicio >= 250);
});

test("o prazo interrompe o envio em andamento", async () => {
  const { falso, enviados } = cliente([]);
  await assert.rejects(
    new TranscribeStreaming({ ...CONFIG, ritmo: 1, timeoutMs: 150 }, falso).transcrever(Buffer.alloc(BYTES_POR_BLOCO * 50)),
    TranscricaoIndisponivel,
  );
  assert.ok(enviados[0].blocos.length < 50);
});
