import assert from "node:assert/strict";
import { test } from "node:test";
import { conteudoSha256, dataValida, procurarCiclo, validarPedido, type NovaComposicao } from "./composicao";

const grafo = (arestas: Record<string, string[]>) => {
  const chamadas: string[][] = [];
  const carregar = async (codigos: string[]) => {
    chamadas.push(codigos);
    return new Map(codigos.filter((c) => arestas[c]).map((c) => [c, arestas[c]]));
  };
  return { carregar, chamadas };
};

test("procurarCiclo acha o caminho de volta à raiz e carrega um nível por vez", async () => {
  const { carregar, chamadas } = grafo({ B: ["C"], C: ["A", "D"], D: [] });
  assert.deepEqual(await procurarCiclo("A", ["B"], carregar), ["A", "B", "C", "A"]);
  assert.deepEqual(chamadas, [["B"], ["C"], ["D"]]);
});

test("procurarCiclo: auto-referência é ciclo; diamante sem volta e filhas inexistentes não são", async () => {
  assert.deepEqual(await procurarCiclo("A", ["A"], grafo({}).carregar), ["A", "A"]);
  assert.equal(await procurarCiclo("A", ["B", "C"], grafo({ B: ["D"], C: ["D"], D: ["E"] }).carregar), null);
  assert.equal(await procurarCiclo("A", ["X"], grafo({}).carregar), null);
  assert.equal(await procurarCiclo("A", ["B"], grafo({ B: ["C"], C: ["B"] }).carregar), null, "ciclo que não passa pela raiz");
});

test("validarPedido: códigos sem repetição, data real e origens na ordem empresa, comum", () => {
  assert.deepEqual(validarPedido({ codigos: ["X", "X", "Y"], data_base: "2026-02-28" }),
    { codigos: ["X", "Y"], data_base: "2026-02-28", origens: ["empresa", "comum"] });
  assert.deepEqual(validarPedido({ codigos: [], data_base: "2026-01-01", origens: ["comum", "empresa"] }).origens, ["empresa", "comum"]);
  assert.deepEqual(validarPedido({ codigos: ["X"], data_base: "2026-01-01", origens: ["comum"] }).origens, ["comum"]);
  for (const pedido of [
    { codigos: ["X"], data_base: "2026-02-30" }, { codigos: ["X"], data_base: "2026-01" },
    { codigos: ["a b"], data_base: "2026-01-01" }, { codigos: ["X"], data_base: "2026-01-01", origens: [] },
    { codigos: ["X"], data_base: "2026-01-01", origens: ["outra"] }, { codigos: Array(501).fill("X"), data_base: "2026-01-01" },
  ]) {
    assert.throws(() => validarPedido(pedido as never), RangeError, JSON.stringify(pedido).slice(0, 80));
  }
});

test("dataValida recusa dia inexistente e formato fora de AAAA-MM-DD", () => {
  assert.equal(dataValida("2028-02-29"), true);
  assert.equal(dataValida("2026-02-29"), false);
  assert.equal(dataValida("2026-1-01"), false);
});

test("conteudoSha256 muda com qualquer campo do item e não com a ordem das chaves", () => {
  const item = { tipo: "material", codigo: "c", descricao: "d", unidade: "m³", coeficiente: "1.0000000000", especialidade: null,
    perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null } as const;
  const base: NovaComposicao = { codigo: "X", descricao: "x", unidade: "m³", vigente_desde: "2026-01-01", usa_custo: "filhos",
    fonte: "f", itens: [item] };
  const reordenado = { itens: [{ ...item }], fonte: "f", usa_custo: "filhos", vigente_desde: "2026-01-01", unidade: "m³", descricao: "x", codigo: "X" };
  assert.equal(conteudoSha256(base), conteudoSha256(reordenado as NovaComposicao));
  assert.notEqual(conteudoSha256(base), conteudoSha256({ ...base, itens: [{ ...item, perda_pct: "0.0000" }] }));
  assert.notEqual(conteudoSha256(base), conteudoSha256({ ...base, vigente_desde: "2026-02-01" }));
});
