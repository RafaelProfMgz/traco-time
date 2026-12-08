import assert from "node:assert/strict";
import { test } from "node:test";
import type { Mensagem } from "../domain/assistente";
import { AnexoIndisponivel, ErroFerramenta, LIMITE_TEXTO_ANEXO, type Anexo } from "../domain/ferramentas";
import { LeituraIndisponivel, LeituraPendente, type Chaves, type ObraReferencia } from "../domain/planejamento";
import {
  ATOR, CandidatosFalsos, DadosFalsos, EMPRESA_A, LeitorFalso, ModeloFalso, RankingFalso, validarChavesFalso, type Resposta, SEGREDO,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const A = { empresa: EMPRESA_A, permissoes: ["obra:ver"] };
const VAZIAS: Omit<Chaves, "tipologia"> = { area: null, capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: null };
const SO_ANEXOS = "Pedido nos anexos.";

const galpao = (id: number, area: string, ano: number): ObraReferencia & { empresa: string } => ({
  id, nome: `Galpão fictício ${area} m²`, tipologia: "Galpão", cidade: null, uf: "MT", ano, area_m2: area, status: "aprovado",
  comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, empresa: EMPRESA_A,
});
const G200 = galpao(1, "200.00", 2024);
const G1000 = galpao(2, "1000.00", 2019);

function montar(textos: Record<string, string> = {}) {
  const ordem: string[] = [];
  const dados = new DadosFalsos([G200, G1000], { [EMPRESA_A]: A.permissoes });
  const candidatos = new CandidatosFalsos({ [EMPRESA_A]: [G200.id, G1000.id] });
  const ranking = new RankingFalso((chaves, lista) => {
    const ordenada = chaves.area === null ? lista
      : [...lista].sort((a, b) => Math.abs((a.area ?? 0) - (chaves.area as number)) - Math.abs((b.area ?? 0) - (chaves.area as number)));
    return ordenada.map((c, i) => ({ id: c.id, similaridade: 90 - i * 10, comparados: [], ausentes: [] }));
  });
  const modelo = new ModeloFalso();
  const conversar = modelo.conversar.bind(modelo);
  modelo.conversar = async (...args) => {
    ordem.push("modelo");
    return conversar(...args);
  };
  const leitor = new LeitorFalso(textos);
  const ler = leitor.ler.bind(leitor);
  leitor.ler = async (nome: string) => {
    ordem.push(`ler ${nome}`);
    return ler(nome);
  };
  const servico = new PlanejamentoService({
    dados, candidatos, ranking, modelo, anexos: leitor, validarChaves: validarChavesFalso, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO,
  });
  return { servico, modelo, ranking, candidatos, leitor, ordem };
}

const anexo = (nome: string): Anexo => ({ nome, conteudo: Buffer.from("x") });
const texto = (conteudo: string): Resposta => ({ mensagem: { role: "assistant", content: [{ text: conteudo }] }, parada: "end_turn" });
const usar = (...usos: [string, string, unknown][]): Resposta => ({
  mensagem: { role: "assistant", content: usos.map(([toolUseId, name, input]) => ({ toolUse: { toolUseId, name, input } })) },
  parada: "tool_use",
});

/** O que uma fonte diz, por regras fixas: o papel do modelo de linguagem no teste. */
function lerFonte(conteudo: string): Record<string, unknown> {
  const dados: Record<string, unknown> = {};
  if (/galp[aã]o/i.test(conteudo)) dados.tipologia = "Galpão";
  const area = /(\d{1,3}(?:\.\d{3})+|\d+)\s*m²/.exec(conteudo);
  if (area) dados.area = Number(area[1].replaceAll(".", ""));
  const uf = /\b(MT|SP|GO)\b/.exec(conteudo);
  if (uf) dados.uf = uf[1];
  return dados;
}

/** Modelo simulado que só enxerga o texto que recebeu na primeira chamada (pedido e blocos `<anexo>`). */
function modeloQueLe(mensagens: Mensagem[]): Resposta {
  const recebido = String(mensagens[0].content[0].text);
  const [pedido] = recebido.split("\n\nAnexos do pedido");
  const fontes: Record<string, unknown>[] = [];
  const doPedido = lerFonte(pedido);
  if (Object.keys(doPedido).length) fontes.push({ fonte: "pedido", ...doPedido });
  for (const [, numero, conteudo] of recebido.matchAll(/<anexo numero="(\d+)"[^>]*>\n([\s\S]*?)\n<\/anexo>/g)) {
    const doAnexo = lerFonte(conteudo);
    if (Object.keys(doAnexo).length) fontes.push({ fonte: `anexo ${numero}`, ...doAnexo });
  }
  const juntas = Object.fromEntries(fontes.flatMap((f) => Object.entries(f)).filter(([campo]) => campo !== "fonte"));
  const input = { entendimento: "Pedido de galpão", ...juntas, ...(recebido.includes("<anexo") ? { fontes } : {}) };
  return { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "m", name: "montar_busca", input } }] }, parada: "tool_use" };
}

test("B1 âncora: memorial só no arquivo dá a mesma área e a mesma primeira obra que o pedido digitado", async () => {
  const digitado = montar();
  digitado.modelo.respostas.push(modeloQueLe, texto("ok"));
  const porTexto = await digitado.servico.assistente(ATOR, A, "Galpão de 1.000 m² em MT");

  const soArquivo = montar({ "memorial.pdf": "Memorial descritivo\nGalpão de 1.000 m² em MT\n" });
  soArquivo.modelo.respostas.push(modeloQueLe, texto("ok"));
  const porArquivo = await soArquivo.servico.assistente(ATOR, A, SO_ANEXOS, [anexo("memorial.pdf")]);

  const esperadas = { ...VAZIAS, tipologia: "Galpão", area: "1000", uf: "MT" };
  assert.deepEqual(porTexto.chaves, esperadas);
  assert.deepEqual(porArquivo.chaves, esperadas);
  assert.deepEqual(porArquivo.semelhantes.map((s) => s.obra.id), [G1000.id, G200.id]);
  assert.deepEqual(porArquivo.semelhantes.map((s) => s.obra.id), porTexto.semelhantes.map((s) => s.obra.id));
  assert.equal(soArquivo.ranking.chamadas[0].chaves.area, 1000);
  assert.deepEqual(soArquivo.candidatos.chamadas[0].medidas, { area: 1000 });
  assert.deepEqual(soArquivo.ordem.slice(0, 2), ["ler memorial.pdf", "modelo"]);
  assert.match(primeiroTexto(soArquivo.modelo), /<anexo numero="1" nome="memorial\.pdf">\nMemorial descritivo\nGalpão de 1\.000 m² em MT\n<\/anexo>/);

  const doMemorial = [{ fonte: "anexo", anexo: 1, nome: "memorial.pdf" }];
  assert.deepEqual(porArquivo.campos, {
    tipologia: { valor: "Galpão", unidade: null, origens: doMemorial },
    area: { valor: "1000", unidade: "m²", origens: doMemorial },
    uf: { valor: "MT", unidade: null, origens: doMemorial },
  });
  assert.deepEqual(porTexto.campos.area, { valor: "1000", unidade: "m²", origens: [{ fonte: "pedido" }] });
  assert.deepEqual([porArquivo.pendencias, porTexto.pendencias], [[], []]);
});

const primeiroTexto = (modelo: ModeloFalso) => String(modelo.chamadas[0].mensagens[0].content[0].text);
const MT_1000 = { ...VAZIAS, tipologia: "Galpão", area: "1000", uf: "MT" };

test("B1: pedido só com CSV usa o conteúdo da planilha nas chaves e no ranking", async () => {
  const { servico, modelo, ranking } = montar({ "lista.csv": "descricao;area;uf\nGalpão;1.000 m²;MT" });
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, SO_ANEXOS, [anexo("lista.csv")]);
  assert.deepEqual(r.chaves, MT_1000);
  assert.equal(r.semelhantes[0].obra.id, G1000.id);
  assert.equal(ranking.chamadas[0].chaves.area, 1000);
  assert.deepEqual(r.campos.area?.origens, [{ fonte: "anexo", anexo: 1, nome: "lista.csv" }]);
  assert.ok(primeiroTexto(modelo).startsWith("(nenhum texto digitado: o pedido está nos anexos)\n\n"));
});

test("B1: texto isolado não chama o leitor, mantém a mensagem e marca a origem pedido", async () => {
  const { servico, modelo, leitor } = montar();
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, "Galpão de 1.000 m² em MT");
  assert.equal(primeiroTexto(modelo), "Galpão de 1.000 m² em MT");
  assert.deepEqual(modelo.chamadas[0].opcoes, { forcar: "montar_busca", maxTokens: 500 });
  assert.deepEqual(leitor.lidos, []);
  assert.deepEqual(r.chaves, MT_1000);
  assert.deepEqual(Object.values(r.campos).map((c) => c?.origens), [[{ fonte: "pedido" }], [{ fonte: "pedido" }], [{ fonte: "pedido" }]]);
  assert.deepEqual(r.pendencias, []);
});

test("B1: texto com anexo complementar junta as fontes e guarda a origem de cada campo", async () => {
  const { servico, modelo, ranking } = montar({ "memorial.txt": "Área construída: 1.000 m²" });
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, "Galpão em MT", [anexo("memorial.txt")]);
  assert.deepEqual(r.chaves, MT_1000);
  assert.equal(ranking.chamadas[0].chaves.area, 1000);
  assert.deepEqual(r.campos, {
    tipologia: { valor: "Galpão", unidade: null, origens: [{ fonte: "pedido" }] },
    area: { valor: "1000", unidade: "m²", origens: [{ fonte: "anexo", anexo: 1, nome: "memorial.txt" }] },
    uf: { valor: "MT", unidade: null, origens: [{ fonte: "pedido" }] },
  });
  assert.deepEqual(r.pendencias, []);
  const ferramenta = modelo.chamadas[0].ferramentas?.[0];
  const fontes = (ferramenta?.inputSchema.json.properties as Record<string, { items: { properties: { fonte: { enum: string[] } } } }>).fontes;
  assert.deepEqual(fontes.items.properties.fonte.enum, ["pedido", "anexo 1"]);
  assert.deepEqual(modelo.chamadas[0].opcoes, { forcar: "montar_busca", maxTokens: 1000 });
});

test("B1: dois anexos com áreas diferentes viram pendência de conflito e a área fica fora da busca", async () => {
  const { servico, modelo, ranking, candidatos } = montar({ "a.pdf": "Galpão de 200 m²", "b.pdf": "Galpão de 1.000 m²" });
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, SO_ANEXOS, [anexo("a.pdf"), anexo("b.pdf")]);
  const a = { fonte: "anexo", anexo: 1, nome: "a.pdf" };
  const b = { fonte: "anexo", anexo: 2, nome: "b.pdf" };
  assert.deepEqual(r.chaves, { ...VAZIAS, tipologia: "Galpão" });
  assert.equal(ranking.chamadas[0].chaves.area, null);
  assert.deepEqual(candidatos.chamadas[0].medidas, {});
  assert.deepEqual(r.campos, { tipologia: { valor: "Galpão", unidade: null, origens: [a, b] } });
  assert.deepEqual(r.pendencias, [{
    tipo: "conflito", campo: "area", mensagem: "As fontes do pedido divergem em area: confirme o valor.",
    valores: [{ valor: "200", unidade: "m²", origem: a }, { valor: "1000", unidade: "m²", origem: b }],
  }]);
  assert.match(String(modelo.chamadas[1].mensagens[0].content[0].text), /"pendencias_do_pedido": \[\{"tipo": "conflito"/);
});

test("B1: leitor fora do ar com texto digitado segue com o texto e avisa a pendência de leitura", async () => {
  const { servico, modelo, leitor, ranking } = montar();
  leitor.falhas.set("memorial.pdf", new AnexoIndisponivel());
  modelo.respostas.push(modeloQueLe, usar(["l", "ler_anexo", { anexo: 1 }]), texto("ok"));
  const r = await servico.assistente(ATOR, A, "Galpão de 1.000 m² em MT", [anexo("memorial.pdf")]);
  assert.deepEqual(r.chaves, MT_1000);
  assert.equal(ranking.chamadas.length, 1);
  assert.deepEqual(leitor.lidos, ["memorial.pdf"]);
  assert.deepEqual(modelo.chamadas[2].mensagens.at(-1)?.content, [{
    toolResult: { toolUseId: "l", content: [{ json: { erro: "a leitura de anexos está indisponível no momento" } }], status: "error" },
  }]);
  assert.match(primeiroTexto(modelo), /<anexo numero="1" nome="memorial\.pdf" leitura="indisponivel"><\/anexo>/);
  assert.deepEqual(r.pendencias, [{
    tipo: "leitura", origem: { fonte: "anexo", anexo: 1, nome: "memorial.pdf" },
    mensagem: "A leitura deste anexo está indisponível no momento. Envie de novo ou digite o pedido.",
  }]);
});

test("B1: só anexos e leitor fora do ar é erro explícito, sem chamar o modelo nem o ranking", async () => {
  const { servico, modelo, leitor, ranking } = montar();
  leitor.falhas.set("memorial.pdf", new AnexoIndisponivel());
  await assert.rejects(servico.assistente(ATOR, A, SO_ANEXOS, [anexo("memorial.pdf")]), LeituraIndisponivel);
  assert.deepEqual([modelo.chamadas.length, ranking.chamadas.length], [0, 0]);
});

test("B1: só anexos ilegíveis é pendência de leitura, nunca medida inventada", async () => {
  const { servico, modelo, leitor, ranking } = montar({ "scan.pdf": "  \n" });
  leitor.falhas.set("foto.pdf", new ErroFerramenta("PDF sem texto selecionável."));
  await assert.rejects(servico.assistente(ATOR, A, SO_ANEXOS, [anexo("scan.pdf"), anexo("foto.pdf")]), (erro) => erro instanceof LeituraPendente
    && erro.message === "Não há texto legível nos anexos (scan.pdf: o anexo não tem texto legível; foto.pdf: PDF sem texto selecionável.). "
      + "Digite o pedido ou envie um arquivo com texto selecionável.");
  assert.deepEqual([modelo.chamadas.length, ranking.chamadas.length], [0, 0]);
});

test("B1: erro inesperado do leitor propaga em vez de virar resultado vazio", async () => {
  const { servico, modelo, leitor } = montar();
  const bug = new Error("bug");
  leitor.falhas.set("memorial.pdf", bug);
  await assert.rejects(servico.assistente(ATOR, A, "Galpão de 1.000 m²", [anexo("memorial.pdf")]), (erro) => erro === bug);
  assert.equal(modelo.chamadas.length, 0);
});

test("B1: dado atribuído a anexo ilegível ou a texto não digitado é descartado", async () => {
  const { servico, modelo } = montar({ "memorial.pdf": "Galpão", "vazio.txt": "" });
  modelo.respostas.push(usar(["m", "montar_busca", {
    tipologia: "Galpão", area: 5000, uf: "SP",
    fontes: [{ fonte: "anexo 1", tipologia: "Galpão" }, { fonte: "anexo 2", area: 5000 }, { fonte: "pedido", uf: "SP" }],
  }]), texto("ok"));
  const r = await servico.assistente(ATOR, A, SO_ANEXOS, [anexo("memorial.pdf"), anexo("vazio.txt")]);
  assert.deepEqual(r.chaves, { ...VAZIAS, tipologia: "Galpão" });
  assert.deepEqual(r.pendencias.map((p) => p.tipo), ["leitura"]);
});

test("B1: anexo maior que o limite é lido até o limite e a resposta avisa o corte", async () => {
  const { servico, modelo } = montar({ "memorial.txt": `Galpão de 1.000 m² em MT\n${"a".repeat(LIMITE_TEXTO_ANEXO)}` });
  modelo.respostas.push(modeloQueLe, texto("ok"));
  const r = await servico.assistente(ATOR, A, SO_ANEXOS, [anexo("memorial.txt")]);
  assert.deepEqual(r.chaves, MT_1000);
  assert.deepEqual(r.pendencias.map((p) => p.tipo), ["leitura_cortada"]);
  assert.ok(primeiroTexto(modelo).length < LIMITE_TEXTO_ANEXO + 1000);
});

test("B1: com anexos e sem fontes declaradas pelo modelo, nenhum dado do modelo é aceito como confirmado", async () => {
  const { servico, modelo, ranking } = montar({ "memorial.pdf": "Galpão de 1.000 m² em MT" });
  modelo.respostas.push(usar(["m", "montar_busca", { tipologia: "Galpão", area: 5000, uf: "SP" }]), texto("ok"));
  const r = await servico.assistente(ATOR, A, SO_ANEXOS, [anexo("memorial.pdf")]);
  assert.deepEqual(r.chaves, { ...VAZIAS, tipologia: "Galpão" });
  assert.equal(ranking.chamadas[0].chaves.area, null);
  assert.deepEqual(r.campos, { tipologia: { valor: "Galpão", unidade: null, origens: [] } });
});
