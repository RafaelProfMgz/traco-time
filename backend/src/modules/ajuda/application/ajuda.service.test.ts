import assert from "node:assert/strict";
import { test } from "node:test";
import type { Artigo } from "../domain/artigos";
import { AjudaService, SEM_ARTIGO, alternados, sistemaDaAjuda, type ModeloDaAjuda, type TurnoDaAjuda } from "./ajuda.service";

const ARTIGOS: Artigo[] = [
  { id: "orcamento", titulo: "Montar um orçamento", rota: "/projetar", palavras: ["orçamento", "novo"], texto: "Clique em Novo orçamento." },
  { id: "precos", titulo: "Importar a tabela de preços", rota: "/precos?importar=1", palavras: ["preço", "planilha"], texto: "Abra Tabela de preços." },
  { id: "tema", titulo: "Trocar o tema", rota: null, palavras: ["escuro", "claro"], texto: "Em Configurações, escolha a aparência." },
];

class ModeloFalso implements ModeloDaAjuda {
  chamadas: { sistema: string; turnos: TurnoDaAjuda[] }[] = [];
  constructor(private readonly resposta: string | null) {}
  async responder(sistema: string, turnos: TurnoDaAjuda[]) {
    this.chamadas.push({ sistema, turnos });
    return this.resposta;
  }
}

test("responde com o modelo sobre os artigos encontrados, sem os outros", async () => {
  const modelo = new ModeloFalso("Clique em **Novo orçamento**.");
  const r = await new AjudaService(ARTIGOS, modelo).perguntar("como faço um orçamento novo?", [], null);
  assert.equal(r.origem, "ia");
  assert.equal(r.resposta, "Clique em **Novo orçamento**.");
  assert.deepEqual(r.artigos.map((a) => a.id), ["orcamento"]);
  assert.match(modelo.chamadas[0].sistema, /Montar um orçamento/);
  assert.doesNotMatch(modelo.chamadas[0].sistema, /Trocar o tema/);
});

test("sem artigo, não chama o modelo e diz que não sabe", async () => {
  const modelo = new ModeloFalso("inventado");
  const r = await new AjudaService(ARTIGOS, modelo).perguntar("qual a previsão do tempo?", [], null);
  assert.equal(r.resposta, SEM_ARTIGO);
  assert.equal(r.origem, "artigos");
  assert.equal(modelo.chamadas.length, 0);
});

test("com o modelo fora do ar, devolve o texto do artigo", async () => {
  const r = await new AjudaService(ARTIGOS, new ModeloFalso(null)).perguntar("modo escuro", [], null);
  assert.equal(r.origem, "artigos");
  assert.match(r.resposta, /Trocar o tema/);
  assert.match(r.resposta, /aparência/);
});

test("pergunta de seguimento usa a pergunta anterior para achar o artigo", async () => {
  const modelo = new ModeloFalso("ok");
  const historico: TurnoDaAjuda[] = [{ papel: "usuario", texto: "importar planilha de preço" }, { papel: "assistente", texto: "Abra..." }];
  const r = await new AjudaService(ARTIGOS, modelo).perguntar("e depois?", historico, null);
  assert.deepEqual(r.artigos.map((a) => a.id), ["precos"]);
  assert.deepEqual(modelo.chamadas[0].turnos.map((t) => t.papel), ["usuario", "assistente", "usuario"]);
});

test("a tela aberta desempata a favor do artigo dela", async () => {
  const empate: Artigo[] = [
    { id: "a", titulo: "Exportar", rota: "/obras", palavras: [], texto: "" },
    { id: "b", titulo: "Exportar", rota: "/historicos", palavras: [], texto: "" },
  ];
  const r = await new AjudaService(empate, new ModeloFalso("ok")).perguntar("exportar", [], "/historicos");
  assert.equal(r.artigos[0].id, "b");
});

test("alternados junta turnos seguidos do mesmo papel e começa pelo usuário", () => {
  assert.deepEqual(alternados([
    { papel: "assistente", texto: "oi" },
    { papel: "usuario", texto: "a" },
    { papel: "usuario", texto: "b" },
    { papel: "assistente", texto: "c" },
  ]), [{ papel: "usuario", texto: "a\n\nb" }, { papel: "assistente", texto: "c" }]);
});

test("o sistema proíbe inventar e dar orientação de engenharia", () => {
  const sistema = sistemaDaAjuda([ARTIGOS[0]]);
  assert.match(sistema, /SOMENTE os artigos/);
  assert.match(sistema, /Nunca invente/);
  assert.match(sistema, /engenharia/);
});
