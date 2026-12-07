import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lerNovaComposicao } from "./composicoes.schema";

const gabarito = () => JSON.parse(readFileSync("../docs/api/fixtures/gabarito-piso/composicao-piso.json", "utf8")) as Record<string, unknown>;

const daEmpresa = () => {
  const corpo = gabarito();
  delete corpo.fonte;
  return corpo as Record<string, unknown> & { itens: Record<string, unknown>[] };
};

const falhas = (corpo: unknown) => {
  const lido = lerNovaComposicao(corpo);
  assert.equal(lido.ok, false);
  return (lido as { detail: { type: string; loc: (string | number)[]; msg: string }[] }).detail.map((d) => [d.type, d.loc.join(".")]);
};

test("a composição do gabarito vira decimais na escala: coeficiente com 10 casas, perda zero declarada com 4", () => {
  const lido = lerNovaComposicao(daEmpresa());
  assert.ok(lido.ok);
  assert.deepEqual(lido.valor.itens.map((i) => [i.tipo, i.unidade, i.coeficiente, i.especialidade, i.perda_pct]), [
    ["material", "m³", "1.0000000000", null, "0.0000"], ["mao_de_obra", "h", "0.5000000000", "pedreiro", "0.0000"],
  ]);
  assert.equal(lido.valor.fonte, undefined);
  const curadoria = lerNovaComposicao(gabarito(), { comFonte: true, loc: [] });
  assert.ok(curadoria.ok && curadoria.valor.fonte?.startsWith("Gabarito fictício"));
});

test("ausentes opcionais ficam null/false, nunca zero; número JSON é aceito como decimal", () => {
  const corpo = daEmpresa();
  corpo.itens = [{ tipo: "equipamento", codigo: "e", descricao: "Betoneira de teste", unidade: "h", coeficiente: 0.25 }];
  const lido = lerNovaComposicao(corpo);
  assert.ok(lido.ok);
  assert.deepEqual(lido.valor.itens[0], {
    tipo: "equipamento", codigo: "e", descricao: "Betoneira de teste", unidade: "h", coeficiente: "0.2500000000",
    especialidade: null, perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null,
  });
});

test("unidade obrigatória, coeficiente decimal >= 0 e escala recusam com 422 em lista", () => {
  const corpo = daEmpresa();
  delete corpo.unidade;
  corpo.itens = [
    { ...corpo.itens[0], unidade: " " },
    { ...corpo.itens[0], coeficiente: "-1" },
    { ...corpo.itens[0], coeficiente: "0.00000000001" },
    { ...corpo.itens[0], coeficiente: "abc" },
    { ...corpo.itens[0], perda_pct: "-0.1" },
  ];
  assert.deepEqual(falhas(corpo), [
    ["missing", "body.unidade"], ["string_too_short", "body.itens.0.unidade"], ["greater_than_equal", "body.itens.1.coeficiente"],
    ["decimal_max_places", "body.itens.2.coeficiente"], ["decimal_parsing", "body.itens.3.coeficiente"],
    ["greater_than_equal", "body.itens.4.perda_pct"],
  ]);
});

test("especialidade só em mão de obra; filha só em serviço; campo desconhecido, vigência e lista vazia recusados", () => {
  const corpo = daEmpresa();
  corpo.vigente_desde = "2026-02-30";
  corpo.extra = 1;
  corpo.itens = [
    { ...corpo.itens[0], especialidade: "pedreiro" },
    { ...corpo.itens[0], composicao_filha_codigo: "outra" },
    { ...corpo.itens[0], tipo: "servico", composicao_filha_codigo: "com espaço" },
    { ...corpo.itens[0], perda: "1" },
  ];
  assert.deepEqual(falhas(corpo), [
    ["value_error", "body.vigente_desde"], ["extra_forbidden", "body.extra"], ["value_error", "body.itens.0.especialidade"],
    ["value_error", "body.itens.1.composicao_filha_codigo"], ["string_pattern_mismatch", "body.itens.2.composicao_filha_codigo"],
    ["extra_forbidden", "body.itens.3.perda"],
  ]);
  assert.deepEqual(falhas({ ...daEmpresa(), itens: [] }), [["too_short", "body.itens"]]);
  assert.deepEqual(falhas({ ...daEmpresa(), fonte: "x" }), [["extra_forbidden", "body.fonte"]], "a empresa não envia fonte");
  assert.deepEqual(falhas(undefined), [["missing", "body"]]);
  assert.deepEqual(falhas([]), [["model_attributes_type", "body"]]);
});
