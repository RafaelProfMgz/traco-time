import assert from "node:assert/strict";
import { test } from "node:test";
import { ARTIGOS } from "./artigos";
import { melhoresArtigos } from "./busca";

test("artigos com id único, texto e rota do app", () => {
  assert.equal(new Set(ARTIGOS.map((a) => a.id)).size, ARTIGOS.length);
  for (const a of ARTIGOS) {
    assert.ok(a.texto.length > 40, a.id);
    if (a.rota !== null) assert.match(a.rota, /^\/[a-z]/, a.id);
  }
});

test("perguntas comuns caem no artigo certo", () => {
  const casos: [string, string][] = [
    ["como monto um novo orçamento?", "novo-orcamento"],
    ["como importo a tabela de preços?", "importar-precos"],
    ["como aprovo as linhas na revisão em lote", "revisao-lote"],
    ["quero comparar duas obras", "comparar-obras"],
    ["como coloco o modo escuro", "tema"],
    ["esqueci minha senha", "conta"],
    ["como adiciono um usuário na equipe", "equipe"],
  ];
  for (const [pergunta, id] of casos) assert.equal(melhoresArtigos(ARTIGOS, pergunta, null)[0]?.id, id, pergunta);
});
