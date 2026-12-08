import { expect, test } from "@playwright/test";
import {
  destacarTrechos,
  formatarDuracao,
  mensagemDoErroDeAudio,
  rotuloDaIncerteza,
  TAMANHO_MAXIMO_AUDIO,
  validarArquivoDeAudio,
  validarDuracaoDoAudio,
  type TrechoIncerto,
} from "../lib/audio-enviado";

const incerto = (texto: string, inicio_s = 12): TrechoIncerto => ({ texto, inicio_s, fim_s: inicio_s + 1, motivo: "quinze ou cinquenta?" });

test("aceita MP3, M4A, OGG e Opus em qualquer caixa", () => {
  for (const nome of ["pedido.mp3", "pedido.M4A", "zap.ogg", "zap.opus"]) {
    expect(validarArquivoDeAudio({ name: nome, size: 1000 })).toBeNull();
  }
});

test("recusa formato fora da lista, arquivo vazio e acima de 10 MB", () => {
  expect(validarArquivoDeAudio({ name: "pedido.wav", size: 1000 })).toContain("Formato .wav não aceito");
  expect(validarArquivoDeAudio({ name: "pedido", size: 1000 })).toContain("Formato desconhecido");
  expect(validarArquivoDeAudio({ name: "pedido.mp3", size: 0 })).toBe("O arquivo de áudio está vazio.");
  expect(validarArquivoDeAudio({ name: "pedido.mp3", size: TAMANHO_MAXIMO_AUDIO })).toBeNull();
  expect(validarArquivoDeAudio({ name: "pedido.mp3", size: TAMANHO_MAXIMO_AUDIO + 1 })).toContain("10 MB");
});

test("duração acima de 5 minutos é recusada; sem duração lida, a API decide", () => {
  expect(validarDuracaoDoAudio(300)).toBeNull();
  expect(validarDuracaoDoAudio(301)).toBe("O áudio tem 5:01. Envie um áudio de até 5 minutos.");
  expect(validarDuracaoDoAudio(null)).toBeNull();
  expect(validarDuracaoDoAudio(Number.POSITIVE_INFINITY)).toBeNull();
});

test("formata a duração em minutos e segundos", () => {
  expect(formatarDuracao(0)).toBe("0:00");
  expect(formatarDuracao(65.4)).toBe("1:05");
  expect(formatarDuracao(299.6)).toBe("5:00");
});

test("erro da transcrição: 422 usa o detalhe da API e 503 diz que o serviço está fora", () => {
  expect(mensagemDoErroDeAudio(422, "Áudio com mais de 5 minutos.")).toBe("Áudio com mais de 5 minutos.");
  expect(mensagemDoErroDeAudio(422, "")).toContain("até 5 minutos");
  expect(mensagemDoErroDeAudio(503, "Serviço temporariamente indisponível.")).toContain("fora do ar");
  expect(mensagemDoErroDeAudio(undefined, "Não foi possível conectar à API do TRAÇO.")).toBe("Não foi possível conectar à API do TRAÇO.");
});

test("motivo do trecho incerto vira texto legível; motivo desconhecido aparece como veio", () => {
  expect(rotuloDaIncerteza("numero_ambiguo")).toBe("número que pode ter sido ouvido errado");
  expect(rotuloDaIncerteza("baixa_confianca")).toBe("palavra pouco clara no áudio");
  expect(rotuloDaIncerteza("outro")).toBe("outro");
});

test("destaca o trecho incerto com o contexto em volta", () => {
  const texto = "Galpão de 1.200 m² com quinze metros de pé-direito em Sorriso";
  const [d] = destacarTrechos(texto, [incerto("quinze")], new Set(), 10);
  expect(d.indice).toBe(0);
  expect(d.marcado).toBe("quinze");
  expect(d.antes).toBe("…00 m² com ");
  expect(d.depois).toBe(" metros de…");
});

test("trecho confirmado ou reescrito pela pessoa sai da lista", () => {
  const trechos = [incerto("quinze"), incerto("Sorriso", 20)];
  const texto = "Galpão com quinze metros em Sorriso";
  expect(destacarTrechos(texto, trechos).map((d) => d.indice)).toEqual([0, 1]);
  expect(destacarTrechos(texto, trechos, new Set([0])).map((d) => d.indice)).toEqual([1]);
  expect(destacarTrechos("Galpão com cinquenta metros em Sorriso", trechos).map((d) => d.indice)).toEqual([1]);
  expect(destacarTrechos("", trechos)).toEqual([]);
});

test("o mesmo texto incerto repetido marca cada ocorrência em ordem", () => {
  const texto = "quinze pilares e quinze vigas";
  const trechos = [incerto("quinze", 1), incerto("quinze", 4)];
  expect(destacarTrechos(texto, trechos).map((d) => d.antes)).toEqual(["", "quinze pilares e "]);
  expect(destacarTrechos(texto, trechos, new Set([0])).map((d) => d.antes)).toEqual(["quinze pilares e "]);
});

test("busca sem diferenciar maiúsculas e preserva a grafia do texto", () => {
  const [d] = destacarTrechos("Obra em SORRISO/MT", [incerto("sorriso")]);
  expect(d.marcado).toBe("SORRISO");
});
