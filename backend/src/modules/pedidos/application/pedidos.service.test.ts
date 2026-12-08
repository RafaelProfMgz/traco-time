import assert from "node:assert/strict";
import { test } from "node:test";
import { MENSAGEM_AUDIO_LONGO, MENSAGEM_FORMATO_AUDIO, MENSAGEM_SEM_AUDIO, MENSAGEM_SEM_FALA } from "../domain/audio";
import { ArquivoInvalido, ProcessamentoIndisponivel, TAMANHO_MAXIMO, TranscricaoIndisponivel } from "../domain/pedido";
import { conversorIndisponivel, conversorRecusando, montarWav, processamentoFalso, transcritorFalso } from "./dobles";
import { PedidosService } from "./pedidos.service";
import type { Processamento } from "./portas";

const MP3 = Buffer.concat([Buffer.from("ID3\x04\x00", "latin1"), Buffer.alloc(32, 0)]);
const MP3_SEM_ID3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A \x00\x00\x00\x00", "latin1"), Buffer.alloc(16)]);
const OGG = Buffer.concat([Buffer.from("OggS\x00\x02", "latin1"), Buffer.alloc(32), Buffer.from("OpusHead", "latin1")]);

function servicoComTexto() {
  const chamadas: unknown[][] = [];
  const processamento: Processamento = {
    texto: async (extensao, conteudo) => {
      chamadas.push(["texto", extensao, conteudo.length]);
      return { texto: "lido", paginas: null, avisos: [] };
    },
    pcm: async () => assert.fail("não converte arquivo de texto"),
  };
  return { chamadas, servico: new PedidosService(processamento, transcritorFalso().transcritor) };
}

test("encaminha o arquivo validado com a extensão em minúsculas", async () => {
  const { chamadas, servico } = servicoComTexto();
  assert.deepEqual(await servico.lerArquivo("Pedido.CSV", Buffer.from("a;b")), { texto: "lido", paginas: null, avisos: [] });
  assert.deepEqual(chamadas, [["texto", ".csv", 3]]);
});

test("não chama o processamento com arquivo inválido", () => {
  const { chamadas, servico } = servicoComTexto();
  assert.throws(() => servico.lerArquivo("a.docx", Buffer.from("x")), ArquivoInvalido);
  assert.throws(() => servico.lerArquivo("a.txt", Buffer.alloc(TAMANHO_MAXIMO + 1)), ArquivoInvalido);
  assert.deepEqual(chamadas, []);
});

test("WAV do ditado vai direto ao transcritor, sem o conversor, com a duração do PCM", async () => {
  const { chamadas, transcritor } = transcritorFalso("  Silo metálico \n");
  const processamento = processamentoFalso();
  const servico = new PedidosService(processamento, transcritor);
  const pcm = Buffer.alloc(32_000 * 2 + 16_000, 1);
  assert.deepEqual(await servico.transcrever(montarWav(pcm)), { texto: "Silo metálico", duracao_segundos: 2.5, trechos_incertos: [] });
  assert.deepEqual(chamadas, [pcm]);
  assert.deepEqual(processamento.convertidos, []);
});

test("MP3, M4A e OGG/Opus são reconhecidos pelo conteúdo, convertidos pelo serviço e transcritos", async () => {
  const casos: [Buffer, string][] = [[MP3, ".mp3"], [MP3_SEM_ID3, ".mp3"], [M4A, ".m4a"], [OGG, ".ogg"]];
  for (const [audio, extensao] of casos) {
    const pcm = Buffer.alloc(6400, 2);
    const processamento = processamentoFalso({ pcm, duracao_segundos: 0.204 });
    const { chamadas, transcritor } = transcritorFalso("quinze metros");
    const resposta = await new PedidosService(processamento, transcritor).transcrever(audio);
    assert.deepEqual(resposta, { texto: "quinze metros", duracao_segundos: 0.2, trechos_incertos: [] }, extensao);
    assert.deepEqual(processamento.convertidos, [extensao]);
    assert.deepEqual(chamadas, [pcm]);
  }
});

test("os trechos incertos do transcritor chegam na resposta", async () => {
  const trechos = [{ texto: "quinze", inicio_s: 1.2, fim_s: 1.6, motivo: "numero_ambiguo" as const }];
  const servico = new PedidosService(processamentoFalso(), transcritorFalso("quinze metros", trechos).transcritor);
  assert.deepEqual((await servico.transcrever(OGG)).trechos_incertos, trechos);
});

test("não chama o transcritor com áudio vazio, de formato desconhecido ou longo demais", async () => {
  const { chamadas, transcritor } = transcritorFalso();
  const processamento = processamentoFalso();
  const servico = new PedidosService(processamento, transcritor);
  await assert.rejects(servico.transcrever(Buffer.alloc(0)), { message: MENSAGEM_SEM_AUDIO });
  await assert.rejects(servico.transcrever(Buffer.from("\x1aE\xdf\xa3 webm", "latin1")), { message: MENSAGEM_FORMATO_AUDIO });
  await assert.rejects(servico.transcrever(Buffer.from("texto qualquer")), { message: MENSAGEM_FORMATO_AUDIO });
  await assert.rejects(servico.transcrever(montarWav(300 * 32_000 + 2)), { message: MENSAGEM_AUDIO_LONGO });
  assert.deepEqual(processamento.convertidos, []);
  assert.deepEqual(chamadas, []);
});

test("conversão longa demais, vazia ou recusada pelo serviço é 422 e não chega ao transcritor", async () => {
  const casos: [ReturnType<typeof processamentoFalso>, string][] = [
    [processamentoFalso({ pcm: Buffer.alloc(4), duracao_segundos: 300.5 }), MENSAGEM_AUDIO_LONGO],
    [processamentoFalso({ pcm: Buffer.alloc(300 * 32_000 + 2), duracao_segundos: 300 }), MENSAGEM_AUDIO_LONGO],
    [processamentoFalso({ pcm: Buffer.alloc(1), duracao_segundos: 0 }), MENSAGEM_SEM_AUDIO],
    [conversorRecusando("Arquivo de áudio corrompido."), "Arquivo de áudio corrompido."],
  ];
  for (const [processamento, mensagem] of casos) {
    const { chamadas, transcritor } = transcritorFalso();
    await assert.rejects(new PedidosService(processamento, transcritor).transcrever(MP3), (erro) =>
      erro instanceof ArquivoInvalido && erro.message === mensagem);
    assert.deepEqual(chamadas, []);
  }
});

test("conversor fora do ar segue como ProcessamentoIndisponivel, não como falha da transcrição", async () => {
  const { chamadas, transcritor } = transcritorFalso();
  await assert.rejects(new PedidosService(conversorIndisponivel(), transcritor).transcrever(M4A), (erro) =>
    erro instanceof ProcessamentoIndisponivel && !(erro instanceof TranscricaoIndisponivel));
  assert.deepEqual(chamadas, []);
});

test("texto vazio do transcritor é 422 de falta de fala, nunca texto vazio", async () => {
  for (const texto of ["", "  \n"]) {
    const servico = new PedidosService(processamentoFalso(), transcritorFalso(texto).transcritor);
    await assert.rejects(servico.transcrever(montarWav(4)), { name: "Error", message: MENSAGEM_SEM_FALA });
    await assert.rejects(servico.transcrever(montarWav(4)), ArquivoInvalido);
  }
});

test("a indisponibilidade do provedor segue como TranscricaoIndisponivel", async () => {
  const servico = new PedidosService(processamentoFalso(), transcritorFalso(new TranscricaoIndisponivel()).transcritor);
  await assert.rejects(servico.transcrever(montarWav(4)), TranscricaoIndisponivel);
  await assert.rejects(servico.transcrever(MP3), TranscricaoIndisponivel);
});
