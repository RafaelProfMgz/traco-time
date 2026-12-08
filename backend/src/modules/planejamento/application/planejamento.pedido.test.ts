import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Mensagem } from "../domain/assistente";
import type { Anexo } from "../domain/ferramentas";
import { RevisaoInvalida, idDaRevisao, type PedidoRevisavel } from "../domain/pedido";
import type { ObraReferencia } from "../domain/planejamento";
import {
  ATOR, CandidatosFalsos, DadosFalsos, EMPRESA_A, EMPRESA_B, LeitorFalso, ModeloFalso, RankingFalso, validarChavesFalso, type Resposta, SEGREDO,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const A = { empresa: EMPRESA_A, permissoes: ["obra:ver"] };
const B = { empresa: EMPRESA_B, permissoes: ["obra:ver"] };
const SO_ANEXOS = "Pedido nos anexos.";
const PASTA = "../docs/api/fixtures/gabarito-piso";
const arquivo = (nome: string) => readFileSync(`${PASTA}/${nome}`);

/** Texto que o leitor de pedidos devolve para os formatos do memorial, como `workers/processamento/processamento/leitura.py`. */
function lerComoOProcessamento(nome: string, conteudo: Buffer): string {
  if (nome.endsWith(".pdf")) {
    return [...conteudo.toString("latin1").matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)].map(([, linha]) => linha).join("\n");
  }
  const texto = conteudo.toString("utf8").trim();
  if (!nome.endsWith(".csv")) return texto;
  return texto.split(/\r?\n/).map((linha) => {
    const celulas = linha.split(",").map((celula) => celula.trim());
    while (celulas.length && !celulas.at(-1)) celulas.pop();
    return celulas.join(" | ");
  }).filter(Boolean).join("\n");
}

const galpao = (id: number, area: string): ObraReferencia & { empresa: string } => ({
  id, nome: `Galpão fictício ${area} m²`, tipologia: "Galpão", cidade: null, uf: "MT", ano: 2020 + id, area_m2: area, status: "aprovado",
  comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, empresa: EMPRESA_A,
});

function montar() {
  const dados = new DadosFalsos([galpao(1, "200.00"), galpao(2, "1000.00")], { [EMPRESA_A]: A.permissoes, [EMPRESA_B]: B.permissoes });
  const candidatos = new CandidatosFalsos({ [EMPRESA_A]: [1, 2] });
  const ranking = new RankingFalso((_, lista) => lista.map((c, i) => ({ id: c.id, similaridade: 90 - i, comparados: [], ausentes: [] })));
  const modelo = new ModeloFalso();
  const leitor = new LeitorFalso();
  leitor.ler = async (nome: string, conteudo?: Buffer) => {
    leitor.lidos.push(nome);
    return { texto: lerComoOProcessamento(nome, conteudo ?? Buffer.from("")), avisos: [] };
  };
  const servico = new PlanejamentoService({
    dados, candidatos, ranking, modelo, anexos: leitor, validarChaves: validarChavesFalso, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO,
  });
  return { servico, modelo };
}

const decimal = (texto: string) => Number(texto.replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));

/** O papel do modelo: lê cada fonte por regras fixas e devolve as medidas em metros e m², como a ferramenta pede. */
function lerFonte(conteudo: string): Record<string, unknown> {
  const dados: Record<string, unknown> = {};
  if (/galp[aã]o/i.test(conteudo)) dados.tipologia = "Galpão";
  const area = /(\d{1,3}(?:\.\d{3})+|\d+)\s*(?:\|\s*)?m²/.exec(conteudo);
  if (area) dados.area = decimal(area[1]);
  const uf = /\b(MT|SP|GO)\b/.exec(conteudo);
  if (uf) dados.uf = uf[1];
  const espessura = /espessura\D*?(\d+(?:[.,]\d+)?)\s*(?:\|\s*)?(cm|m)\b/i.exec(conteudo);
  if (espessura) dados.espessura = decimal(espessura[1]) / (espessura[2] === "cm" ? 100 : 1);
  const altura = /altura\D*?(\d+(?:[.,]\d+)?)\s*m\b/i.exec(conteudo);
  if (altura) dados.altura = decimal(altura[1]);
  return dados;
}

function modeloQueLe(mensagens: Mensagem[]): Resposta {
  const recebido = String(mensagens[0].content[0].text);
  const [pedido] = recebido.split("\n\nAnexos do pedido");
  const fontes: Record<string, unknown>[] = [];
  const doPedido = lerFonte(pedido.startsWith("(nenhum texto digitado") ? "" : pedido);
  if (Object.keys(doPedido).length) fontes.push({ fonte: "pedido", ...doPedido });
  for (const [, numero, conteudo] of recebido.matchAll(/<anexo numero="(\d+)"[^>]*>\n([\s\S]*?)\n<\/anexo>/g)) {
    const doAnexo = lerFonte(conteudo);
    if (Object.keys(doAnexo).length) fontes.push({ fonte: `anexo ${numero}`, ...doAnexo });
  }
  const juntas = Object.fromEntries(fontes.flatMap((f) => Object.entries(f)).filter(([campo]) => campo !== "fonte"));
  const input = { entendimento: "Piso de galpão", ...juntas, ...(recebido.includes("<anexo") ? { fontes } : {}) };
  return { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "m", name: "montar_busca", input } }] }, parada: "tool_use" };
}

const texto = (conteudo: string): Resposta => ({ mensagem: { role: "assistant", content: [{ text: conteudo }] }, parada: "end_turn" });
const anexo = (nome: string, conteudo: Buffer = arquivo(nome)): Anexo => ({ nome, conteudo });

async function perguntar(pergunta: string, anexos: Anexo[] = []) {
  const { servico, modelo } = montar();
  modelo.respostas.push(modeloQueLe, texto("ok"));
  return { servico, resposta: await servico.assistente(ATOR, A, pergunta, anexos) };
}

const medidas = (pedido: PedidoRevisavel) => Object.fromEntries(Object.entries(pedido.campos)
  .filter(([, v]) => v !== null).map(([campo, v]) => [campo, [v?.valor, v?.unidade]]));
const CONFIRMAR = {
  tipologia: { valor: "Galpão" }, uf: { valor: "MT" }, area: { valor: "1.000", unidade: "m²" }, espessura: { valor: "10", unidade: "cm" },
};

test("E1: texto, CSV e PDF do memorial dão as mesmas medidas normalizadas e a mesma revisão depois de confirmadas", async () => {
  const digitado = await perguntar(readFileSync(`${PASTA}/memorial.txt`, "utf8").trim());
  const porArquivo = await Promise.all(["memorial.txt", "memorial.csv", "memorial.pdf"].map((nome) => perguntar(SO_ANEXOS, [anexo(nome)])));
  const todos = [digitado, ...porArquivo];
  for (const { resposta } of todos) {
    assert.deepEqual(medidas(resposta.pedido), {
      tipologia: ["Galpão", null], uf: ["MT", null], area: ["1000", "m²"], espessura: ["0.1", "m"],
    });
    assert.deepEqual(resposta.pedido.conflitos, []);
  }

  assert.equal(digitado.resposta.pedido.campos.area?.natureza, "declarado");
  assert.deepEqual(digitado.resposta.pedido.campos.area?.origem, { fonte: "pedido", trecho: "Galpão de 1.000 m² em MT" });
  const [txt, csv, pdf] = porArquivo.map(({ resposta }) => resposta.pedido);
  assert.deepEqual(txt.campos.area, {
    valor_original: "1.000", unidade_original: "m²", valor: "1000", unidade: "m²", natureza: "extraido",
    origem: { fonte: "anexo", anexo: 1, nome: "memorial.txt", linha: 2, trecho: "Galpão de 1.000 m² em MT" },
  });
  assert.deepEqual(csv.campos.espessura, {
    valor_original: "0.10", unidade_original: "m", valor: "0.1", unidade: "m", natureza: "extraido",
    origem: { fonte: "anexo", anexo: 1, nome: "memorial.csv", linha: 5, trecho: "espessura_piso | 0.10 | m" },
  });
  assert.deepEqual(pdf.campos.espessura?.origem, { fonte: "anexo", anexo: 1, nome: "memorial.pdf", trecho: "Piso de concreto com espessura de 0,10 m" });
  assert.equal(pdf.campos.espessura?.valor_original, "0,10");
  assert.equal(new Set(porArquivo.map(({ resposta }) => resposta.pedido.revisao_id)).size, 1);
  assert.notEqual(digitado.resposta.pedido.revisao_id, txt.revisao_id);

  const confirmadas = todos.map(({ servico, resposta }) => servico.revisarPedido(A, resposta.pedido, CONFIRMAR, undefined));
  assert.equal(new Set(confirmadas.map(({ pedido }) => pedido.revisao_id)).size, 1);
  for (const { pedido, invalidados } of confirmadas) {
    assert.deepEqual(medidas(pedido), { tipologia: ["Galpão", null], uf: ["MT", null], area: ["1000", "m²"], espessura: ["0.1", "m"] });
    assert.deepEqual(Object.values(pedido.campos).flatMap((v) => (v ? [v.natureza] : [])), Array(4).fill("confirmado"));
    assert.deepEqual(invalidados, []);
  }
  assert.equal(confirmadas[1].pedido.revisao_anterior, txt.revisao_id);
});

test("E1: responder só a UF conserva área e tipologia lidas do memorial", async () => {
  const semUf = Buffer.from("Memorial descritivo de teste\nGalpão de 1.000 m²\nPiso de concreto com espessura de 0,10 m\n");
  const { servico, resposta } = await perguntar(SO_ANEXOS, [anexo("memorial.txt", semUf)]);
  assert.ok(resposta.pedido.lacunas.includes("uf"));
  const { pedido, invalidados } = servico.revisarPedido(A, resposta.pedido, { uf: { valor: "mt" } }, undefined);
  assert.deepEqual(medidas(pedido), { tipologia: ["Galpão", null], uf: ["MT", null], area: ["1000", "m²"], espessura: ["0.1", "m"] });
  assert.deepEqual(pedido.campos.uf, {
    valor_original: "MT", unidade_original: null, valor: "MT", unidade: null, natureza: "confirmado", origem: { fonte: "usuario" },
  });
  assert.equal(pedido.revisao_anterior, resposta.pedido.revisao_id);
  assert.ok(!pedido.lacunas.includes("uf"));
  assert.deepEqual(invalidados, ["semelhantes", "precos"]);
});

test("E1: mudar a espessura invalida só o volume", async () => {
  const { servico, resposta } = await perguntar(SO_ANEXOS, [anexo("memorial.pdf")]);
  const { pedido, invalidados } = servico.revisarPedido(A, resposta.pedido, { espessura: { valor: "12 cm" } }, undefined);
  assert.deepEqual(invalidados, ["volume"]);
  assert.deepEqual([pedido.campos.espessura?.valor, pedido.campos.espessura?.unidade, pedido.campos.espessura?.valor_original],
    ["0.12", "m", "12"]);
  assert.deepEqual([pedido.campos.area?.valor, pedido.campos.uf?.valor], ["1000", "MT"]);

  const area = servico.revisarPedido(A, resposta.pedido, { area: { valor: "1.200", unidade: "m²" } }, undefined);
  assert.deepEqual(area.invalidados, ["semelhantes", "volume", "itens_por_m2"]);
});

test("E1: duas alturas diferentes viram pergunta com os dois valores e as duas origens", async () => {
  const { servico, resposta } = await perguntar("Galpão com altura de 8 m", [anexo("memorial.txt", Buffer.from("Altura livre: 10 m"))]);
  const { pedido } = resposta;
  assert.equal(pedido.campos.altura, null);
  assert.ok(!pedido.lacunas.includes("altura"));
  assert.deepEqual(pedido.conflitos, [{
    campo: "altura",
    mensagem: "As fontes do pedido divergem em altura: qual valor vale?",
    valores: [
      {
        valor_original: "8", unidade_original: "m", valor: "8", unidade: "m", natureza: "declarado",
        origem: { fonte: "pedido", trecho: "Galpão com altura de 8 m" },
      },
      {
        valor_original: "10", unidade_original: "m", valor: "10", unidade: "m", natureza: "extraido",
        origem: { fonte: "anexo", anexo: 1, nome: "memorial.txt", linha: 1, trecho: "Altura livre: 10 m" },
      },
    ],
  }]);

  const { pedido: resolvido, invalidados } = servico.revisarPedido(A, pedido, { altura: { valor: 10 } }, undefined);
  assert.deepEqual(resolvido.conflitos, []);
  assert.deepEqual([resolvido.campos.altura?.valor, resolvido.campos.altura?.natureza], ["10", "confirmado"]);
  assert.deepEqual(invalidados, ["semelhantes", "volume"]);
});

test("E1: o cliente não consegue forjar um valor extraído nem reaproveitar a revisão em outra empresa", async () => {
  const { servico, resposta } = await perguntar("Galpão em MT com 500 m²");
  const forjado = structuredClone(resposta.pedido);
  forjado.campos.area = {
    valor_original: "500", unidade_original: "m²", valor: "500", unidade: "m²", natureza: "extraido",
    origem: { fonte: "anexo", anexo: 1, nome: "laudo.pdf", trecho: "500 m²" },
  };

  assert.throws(() => servico.revisarPedido(A, forjado, {}, undefined),
    (erro) => erro instanceof RevisaoInvalida && erro.loc.join(".") === "body.revisao.revisao_id");

  forjado.revisao_id = idDaRevisao(forjado, EMPRESA_A, SEGREDO);
  const { pedido } = servico.revisarPedido(A, forjado, {}, undefined);
  assert.deepEqual([pedido.campos.area?.natureza, pedido.campos.area?.origem], ["declarado", { fonte: "usuario" }]);
  assert.deepEqual(pedido.campos.tipologia, resposta.pedido.campos.tipologia);

  assert.throws(() => servico.revisarPedido(B, resposta.pedido, { uf: { valor: "GO" } }, undefined), RevisaoInvalida);
});

test("E1: repetir o pedido ou a correção devolve a mesma revisão", async () => {
  const [um, dois] = await Promise.all([1, 2].map(() => perguntar(SO_ANEXOS, [anexo("memorial.csv")])));
  assert.equal(um.resposta.pedido.revisao_id, dois.resposta.pedido.revisao_id);

  const primeira = um.servico.revisarPedido(A, um.resposta.pedido, { uf: { valor: "GO" } }, undefined);
  const repetida = um.servico.revisarPedido(A, structuredClone(um.resposta.pedido), { uf: { valor: "GO" } }, undefined);
  assert.deepEqual(repetida, primeira);

  const semMudanca = um.servico.revisarPedido(A, primeira.pedido, { uf: { valor: "GO" } }, undefined);
  assert.deepEqual(semMudanca, { pedido: primeira.pedido, invalidados: [] });
});

test("E1: anexo ilegível continua como pendência de leitura e não inventa medida no pedido", async () => {
  const { servico, modelo } = montar();
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, "Galpão em MT", [anexo("vazio.txt", Buffer.from(""))]);
  assert.deepEqual(r.pendencias.map((p) => p.tipo), ["leitura"]);
  assert.deepEqual(medidas(r.pedido), { tipologia: ["Galpão", null], uf: ["MT", null] });
  assert.ok(r.pedido.lacunas.includes("area"));
});
