import assert from "node:assert/strict";
import { test } from "node:test";
import { ProcessamentoIndisponivel } from "./erros";
import { ArquivoRecusado, ProcessamentoHttp } from "./processamento";

const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

const DOCUMENTO = {
  metodo: "pdf",
  paginas: 3,
  metadados: { title: "Proposta fictícia" },
  partes: [
    { parte: 1, pagina: 1, aba: null, linha: null, texto: "Capa" },
    { parte: 2, pagina: 3, aba: null, linha: null, texto: "Itens" },
  ],
  tabelas: [{ pagina: 3, indice: 1, rotulo: "pág 3 · tabela 1", linhas: [{ linha: 1, celulas: ["Descrição", "Unid.", null] }] }],
  truncado: false,
};

test("envia o arquivo a /v1/documento com nome genérico e devolve páginas, metadados e tabelas", async () => {
  let chamada: { url: string; nome: string } | undefined;
  const http = (async (url: URL, init: RequestInit) => {
    const campo = (init.body as FormData).get("arquivo") as File;
    chamada = { url: String(url), nome: campo.name };
    return resposta(DOCUMENTO);
  }) as unknown as typeof fetch;
  const cliente = new ProcessamentoHttp({ url: "http://processamento:8002/", timeoutMs: 1000 }, http);
  assert.deepEqual(await cliente.documento(".pdf", Buffer.from("x")), DOCUMENTO);
  assert.deepEqual(chamada, { url: "http://processamento:8002/v1/documento", nome: "arquivo.pdf" });
});

test("422 vira recusa com a mensagem do serviço; demais falhas viram indisponibilidade", async () => {
  const com = (r: () => Promise<Response>) => new ProcessamentoHttp({ url: "http://p/", timeoutMs: 1000 }, r as unknown as typeof fetch);
  await assert.rejects(com(async () => resposta({ detail: "Não consegui abrir o PDF." }, 422)).documento(".pdf", Buffer.from("x")), ArquivoRecusado);
  await assert.rejects(com(async () => resposta({ detail: [] }, 422)).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel);
  await assert.rejects(com(async () => resposta({}, 500)).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel);
  await assert.rejects(com(async () => resposta({ fora: 1 })).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel);
  await assert.rejects(com(async () => { throw new TypeError("fetch failed"); }).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel);
  await assert.rejects(new ProcessamentoHttp({ url: undefined, timeoutMs: 1000 }).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel);
});

test("corpo fora do contrato nunca vira documento vazio", async () => {
  const com = (corpo: unknown) => new ProcessamentoHttp({ url: "http://p/", timeoutMs: 1000 }, (async () => resposta(corpo)) as unknown as typeof fetch);
  const invalidos = [
    { ...DOCUMENTO, truncado: undefined },
    { ...DOCUMENTO, paginas: "3" },
    { ...DOCUMENTO, partes: [{ parte: 1, pagina: "1", aba: null, linha: null, texto: "x" }] },
    { ...DOCUMENTO, tabelas: [{ pagina: 1, indice: 1, rotulo: "r", linhas: [{ linha: 1, celulas: [1] }] }] },
    { ...DOCUMENTO, metadados: { title: 1 } },
    [],
  ];
  for (const [i, corpo] of invalidos.entries()) {
    await assert.rejects(com(corpo).documento(".pdf", Buffer.from("x")), ProcessamentoIndisponivel, `caso ${i}`);
  }
});

test("arquivo acima de 10 MB é recusado sem chamar o serviço", async () => {
  let chamou = false;
  const http = (async () => { chamou = true; return resposta(DOCUMENTO); }) as unknown as typeof fetch;
  const cliente = new ProcessamentoHttp({ url: "http://p/", timeoutMs: 1000 }, http);
  await assert.rejects(cliente.documento(".pdf", Buffer.alloc(10 * 1024 * 1024 + 1)), ArquivoRecusado);
  assert.equal(chamou, false);
});

test("planilha: envia a /v1/planilha e devolve as linhas com as células no tipo do .xlsx", async () => {
  let url = "";
  const corpo = {
    metodo: "xlsb",
    truncado: false,
    abas: [{ nome: "Itens", linhas: [{ linha: 4, celulas: ["Aço", { tipo: "int", texto: "3" }, { tipo: "float", valor: 1.5 }, null, true] }] }],
  };
  const http = (async (u: URL) => {
    url = String(u);
    return resposta(corpo);
  }) as unknown as typeof fetch;
  const cliente = new ProcessamentoHttp({ url: "http://processamento:8002/", timeoutMs: 1000 }, http);
  assert.deepEqual(await cliente.planilha(".xlsb", Buffer.from("x")), {
    metodo: "xlsb",
    truncado: false,
    abas: [{ nome: "Itens", linhas: [[4, ["Aço", { tipo: "int", texto: "3" }, { tipo: "float", valor: 1.5 }, null, true]]] }],
  });
  assert.equal(url, "http://processamento:8002/v1/planilha");
});

test("planilha: célula fora do contrato nunca vira valor vazio", async () => {
  for (const celula of [{ tipo: "int", texto: "1.5" }, { tipo: "float", valor: "1" }, { tipo: "data" }, 3]) {
    const corpo = { metodo: "xls", truncado: false, abas: [{ nome: "A", linhas: [{ linha: 1, celulas: [celula] }] }] };
    const cliente = new ProcessamentoHttp({ url: "http://p/", timeoutMs: 1000 }, (async () => resposta(corpo)) as unknown as typeof fetch);
    await assert.rejects(cliente.planilha(".xls", Buffer.from("x")), ProcessamentoIndisponivel);
  }
});
