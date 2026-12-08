import assert from "node:assert/strict";
import { test } from "node:test";
import { montarWav } from "./wav.dobles";
import {
  DURACAO_MAXIMA_S, extrairPcm, formatoDoAudio, MENSAGEM_AUDIO_LONGO, MENSAGEM_FORMATO_AUDIO, MENSAGEM_SEM_AUDIO, MENSAGEM_WAV_INVALIDO,
  validarPcm,
} from "./audio";
import { ArquivoInvalido } from "./pedido";

const recusa = (mensagem: string) => (erro: unknown) => erro instanceof ArquivoInvalido && erro.message === mensagem;

test("devolve só as amostras de um WAV PCM 16 kHz, 16 bits e mono", () => {
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0]);
  assert.deepEqual(extrairPcm(montarWav(pcm)), pcm);
});

test("aceita chunks extras antes de data e ignora o que vier depois do tamanho declarado", () => {
  const pcm = Buffer.from([1, 0, 2, 0]);
  const base = montarWav(pcm);
  const lista = Buffer.concat([Buffer.from("LIST", "latin1"), Buffer.from([3, 0, 0, 0]), Buffer.from([9, 9, 9, 0])]);
  const comLista = Buffer.concat([base.subarray(0, 36), lista, base.subarray(36)]);
  assert.deepEqual(extrairPcm(comLista), pcm);
  assert.deepEqual(extrairPcm(Buffer.concat([base, Buffer.from("cauda")])), pcm);
});

test("tamanho declarado maior que o arquivo (gravação sem fechamento) usa os bytes recebidos e descarta amostra incompleta", () => {
  const pcm = Buffer.from([1, 0, 2, 0, 3]);
  assert.deepEqual(extrairPcm(montarWav(pcm, { tamanhoDeclarado: 0xffffffff })), pcm.subarray(0, 4));
});

test("recusa o que não é WAV PCM 16 kHz, 16 bits e mono", () => {
  const invalidos = [
    Buffer.alloc(0), Buffer.from("OggS não é WAV"), Buffer.from(montarWav(4)).subarray(0, 30),
    montarWav(4, { formato: 3 }), montarWav(4, { canais: 2 }), montarWav(4, { taxa: 44_100 }), montarWav(4, { bits: 8 }),
  ];
  for (const wav of invalidos) assert.throws(() => extrairPcm(wav), recusa(MENSAGEM_WAV_INVALIDO));
  const semData = montarWav(4).subarray(0, 36);
  assert.throws(() => extrairPcm(semData), recusa(MENSAGEM_WAV_INVALIDO));
});

test("recusa data antes de fmt", () => {
  const base = montarWav(4);
  const dataPrimeiro = Buffer.concat([base.subarray(0, 12), base.subarray(36), base.subarray(12, 36)]);
  assert.throws(() => extrairPcm(dataPrimeiro), recusa(MENSAGEM_WAV_INVALIDO));
});

test("WAV sem amostras é áudio ausente", () => {
  assert.throws(() => extrairPcm(montarWav(0)), recusa(MENSAGEM_SEM_AUDIO));
});

test("5 minutos exatos passam e 1 amostra a mais é recusada", () => {
  const limite = DURACAO_MAXIMA_S * 16_000 * 2;
  assert.equal(extrairPcm(montarWav(limite)).length, limite);
  assert.throws(() => extrairPcm(montarWav(limite + 2)), recusa(MENSAGEM_AUDIO_LONGO));
});

test("o formato do áudio sai do conteúdo, não do nome", () => {
  assert.equal(formatoDoAudio(montarWav(4)), ".wav");
  assert.equal(formatoDoAudio(montarWav(4, { canais: 2 })), ".wav");
  assert.equal(formatoDoAudio(Buffer.from("ID3\x04\x00\x00", "latin1")), ".mp3");
  assert.equal(formatoDoAudio(Buffer.from([0xff, 0xf3, 0x40, 0xc4])), ".mp3");
  assert.equal(formatoDoAudio(Buffer.from("\x00\x00\x00\x1cftypM4A ", "latin1")), ".m4a");
  assert.equal(formatoDoAudio(Buffer.from("OggS\x00\x02", "latin1")), ".ogg");
  for (const outro of [Buffer.alloc(0), Buffer.from([0xff]), Buffer.from("\x1aE\xdf\xa3 webm", "latin1"), Buffer.from("%PDF-1.7")]) {
    assert.throws(() => formatoDoAudio(outro), recusa(MENSAGEM_FORMATO_AUDIO));
  }
});

test("PCM do conversor: amostra incompleta sai, vazio e acima de 5 minutos são recusados", () => {
  assert.deepEqual(validarPcm(Buffer.from([1, 0, 2])), Buffer.from([1, 0]));
  assert.throws(() => validarPcm(Buffer.from([1])), recusa(MENSAGEM_SEM_AUDIO));
  const limite = DURACAO_MAXIMA_S * 16_000 * 2;
  assert.equal(validarPcm(Buffer.alloc(limite)).length, limite);
  assert.throws(() => validarPcm(Buffer.alloc(limite + 2)), recusa(MENSAGEM_AUDIO_LONGO));
});
