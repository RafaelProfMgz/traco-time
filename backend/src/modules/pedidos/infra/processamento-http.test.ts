import assert from "node:assert/strict";
import { test } from "node:test";
import { ArquivoInvalido, ProcessamentoIndisponivel } from "../domain/pedido";
import { ProcessamentoHttp } from "./processamento-http";

const CONFIG = { url: "http://processamento:8002/", timeoutTextoMs: 1000 };

type Chamada = { url: string; form: FormData; redirect?: string; sinal?: AbortSignal | null };

function http(resposta: () => Response | Promise<Response>) {
  const chamadas: Chamada[] = [];
  const falso = (async (url: URL | string, init?: RequestInit) => {
    chamadas.push({ url: String(url), form: init?.body as FormData, redirect: init?.redirect, sinal: init?.signal });
    return resposta();
  }) as typeof fetch;
  return { chamadas, cliente: new ProcessamentoHttp(CONFIG, falso) };
}

const json = (corpo: unknown, status = 200) => Response.json(corpo, { status });

test("texto envia o arquivo com a extensão; serviço sem páginas nem avisos dá `null` e lista vazia", async () => {
  const { chamadas, cliente } = http(() => json({ texto: "Silo" }));
  assert.deepEqual(await cliente.texto(".pdf", Buffer.from("conteudo")), { texto: "Silo", paginas: null, avisos: [] });
  const [chamada] = chamadas;
  assert.equal(chamada.url, "http://processamento:8002/v1/texto");
  assert.equal(chamada.redirect, "error");
  const arquivo = chamada.form.get("arquivo") as File;
  assert.equal(arquivo.name, "arquivo.pdf");
  assert.equal(await arquivo.text(), "conteudo");
  assert.ok(chamada.sinal);
});

test("422 com detail em texto vira ArquivoInvalido com a mesma mensagem", async () => {
  const { cliente } = http(() => json({ detail: "O arquivo está vazio." }, 422));
  await assert.rejects(cliente.texto(".txt", Buffer.from("x")), (erro) =>
    erro instanceof ArquivoInvalido && erro.message === "O arquivo está vazio.");
});

test("falhas e respostas fora do contrato são indisponibilidade", async () => {
  const casos: Array<() => Response | Promise<Response>> = [
    () => json({ detail: "boom" }, 500),
    () => json({ detail: "ocupado" }, 503),
    () => json({ detail: [{ type: "missing", loc: ["body", "arquivo"], msg: "Field required" }] }, 422),
    () => json({ detail: "x".repeat(501) }, 422),
    () => json({ detail: "" }, 422),
    () => json({ texto: 1 }),
    () => json({}),
    () => new Response("não é json"),
    () => new Response("x".repeat(1_048_577)),
    () => json({ texto: "a", paginas: {} }),
    () => json({ texto: "a", paginas: [{ numero: 0, texto: "a", fonte: "nativo", confianca: null }] }),
    () => json({ texto: "a", paginas: [{ numero: 1, texto: "a", fonte: "scanner", confianca: null }] }),
    () => json({ texto: "a", paginas: [{ numero: 1, texto: "a", fonte: "ocr", confianca: "alta" }] }),
    () => json({ texto: "a", paginas: [{ numero: 1, texto: "a", fonte: "ocr" }] }),
    () => json({ texto: "a", paginas: [1, 1].map((numero) => ({ numero, texto: "a", fonte: "nativo", confianca: null })) }),
    () => json({ texto: "a", avisos: null }),
    () => json({ texto: "a", avisos: [{ tipo: "outro", pagina: null, mensagem: "x" }] }),
    () => json({ texto: "a", avisos: [{ tipo: "pagina_ilegivel", pagina: 1.5, mensagem: "x" }] }),
    () => json({ texto: "a", avisos: [{ tipo: "pagina_ilegivel", pagina: 1 }] }),
    () => { throw new TypeError("fetch failed"); },
    () => { throw Object.assign(new Error("tempo"), { name: "TimeoutError" }); },
  ];
  for (const [indice, caso] of casos.entries()) {
    const { cliente } = http(caso);
    await assert.rejects(cliente.texto(".txt", Buffer.from("x")), ProcessamentoIndisponivel, `caso ${indice}`);
  }
});

test("sem URL configurada não chama ninguém", async () => {
  const chamadas: unknown[] = [];
  const cliente = new ProcessamentoHttp({ ...CONFIG, url: undefined }, (async () => { chamadas.push(1); return json({}); }) as typeof fetch);
  await assert.rejects(cliente.texto(".txt", Buffer.from("x")), ProcessamentoIndisponivel);
  assert.deepEqual(chamadas, []);
});

test("o prazo da chamada vem da configuração", async () => {
  const cliente = new ProcessamentoHttp({ ...CONFIG, timeoutTextoMs: 20 },
    ((_url: unknown, init?: RequestInit) => new Promise((_resolve, rejeitar) => {
      init?.signal?.addEventListener("abort", () => rejeitar(init.signal?.reason));
    })) as typeof fetch);
  // AbortSignal.timeout não segura o event loop: sem este timer o runner encerra antes do prazo.
  const mantemLoop = setInterval(() => undefined, 1000);
  try {
    await assert.rejects(cliente.texto(".txt", Buffer.from("x")), ProcessamentoIndisponivel);
  } finally {
    clearInterval(mantemLoop);
  }
});

test("páginas e avisos do serviço chegam conferidos", async () => {
  const corpo = {
    texto: "Laje 15 cm\n\nPlanta",
    paginas: [
      { numero: 1, texto: "Laje 15 cm", fonte: "nativo", confianca: null },
      { numero: 3, texto: "Planta", fonte: "ocr", confianca: 0.42 },
    ],
    avisos: [
      { tipo: "pagina_ilegivel", pagina: 2, mensagem: "Página 2 ilegível." },
      { tipo: "ocr_desligado", pagina: null, mensagem: "OCR desligado." },
    ],
  };
  const { cliente } = http(() => json(corpo));
  assert.deepEqual(await cliente.texto(".pdf", Buffer.from("x")), corpo);
});

const pcm = (corpo: Buffer, cabecalhos: Record<string, string>, status = 200) => new Response(new Uint8Array(corpo), { status, headers: cabecalhos });
const OCTETOS = { "content-type": "application/octet-stream" };

test("pcm envia o áudio no campo arquivo e devolve as amostras com a duração do cabeçalho", async () => {
  const amostras = Buffer.from([1, 0, 2, 0]);
  const { chamadas, cliente } = http(() => pcm(amostras, { ...OCTETOS, "x-duracao-segundos": "12.5" }));
  assert.deepEqual(await cliente.pcm(".m4a", Buffer.from("audio")), { pcm: amostras, duracao_segundos: 12.5 });
  const [chamada] = chamadas;
  assert.equal(chamada.url, "http://processamento:8002/v1/audio/pcm");
  assert.equal(chamada.redirect, "error");
  const arquivo = chamada.form.get("arquivo") as File;
  assert.equal(arquivo.name, "audio.m4a");
  assert.equal(await arquivo.text(), "audio");
});

test("pcm: 422 com detail é ArquivoInvalido; resto fora do contrato é indisponibilidade", async () => {
  const { cliente } = http(() => json({ detail: "Áudio maior que 5 minutos." }, 422));
  await assert.rejects(cliente.pcm(".mp3", Buffer.from("x")), (erro) => erro instanceof ArquivoInvalido && erro.message === "Áudio maior que 5 minutos.");
  const casos: Array<() => Response | Promise<Response>> = [
    () => pcm(Buffer.alloc(4), OCTETOS),
    () => pcm(Buffer.alloc(4), { ...OCTETOS, "x-duracao-segundos": "" }),
    () => pcm(Buffer.alloc(4), { ...OCTETOS, "x-duracao-segundos": "-1" }),
    () => pcm(Buffer.alloc(4), { ...OCTETOS, "x-duracao-segundos": "abc" }),
    () => pcm(Buffer.alloc(4), { "content-type": "application/json", "x-duracao-segundos": "1" }),
    () => json({ detail: "falhou" }, 500),
    () => { throw new TypeError("fetch failed"); },
  ];
  for (const [indice, caso] of casos.entries()) {
    const { cliente: outro } = http(caso);
    await assert.rejects(outro.pcm(".ogg", Buffer.from("x")), (erro) => erro instanceof ProcessamentoIndisponivel && !(erro instanceof ArquivoInvalido), `caso ${indice}`);
  }
});

test("pcm acima de 5 minutos é cortado um pouco além do limite para a regra de domínio recusar", async () => {
  const { cliente } = http(() => pcm(Buffer.alloc(300 * 32_000 + 100), { ...OCTETOS, "x-duracao-segundos": "300" }));
  const { pcm: amostras } = await cliente.pcm(".mp3", Buffer.from("x"));
  assert.equal(amostras.length, 300 * 32_000 + 2);
});
