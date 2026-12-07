import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { conteudoSha256, lerObraModelo, ModeloInvalido } from "./modelo";

const FICTICIO = "src/comandos/catalogo/modelo-ficticio.json";
const ficticio = () => JSON.parse(readFileSync(FICTICIO, "utf8")) as Record<string, unknown>;

function problemas(entrada: unknown): string[] {
  try {
    lerObraModelo(entrada);
  } catch (erro) {
    if (erro instanceof ModeloInvalido) return erro.problemas;
    throw erro;
  }
  return [];
}

test("a fixture fictícia é publicável e chega com os decimais na escala das colunas", () => {
  const modelo = lerObraModelo(ficticio());
  assert.equal(modelo.codigo, "galpao-piso-teste");
  assert.equal(modelo.uf, "MT");
  assert.equal(modelo.data_base, "2026-01");
  assert.deepEqual(modelo.quantitativos[0], { item: "Concreto de teste", unidade: "m³", quantidade: "100.0000" });
  assert.deepEqual(modelo.fatores[1], {
    servico: "Concretagem de piso de teste", insumo: "Mão de obra de teste", unidade: "h", por_unidade: "m²", fator: "0.0500000000",
  });
});

test("mesmo conteúdo com outra grafia decimal dá o mesmo hash; mudar uma quantidade muda o hash", () => {
  const base = ficticio();
  const outraGrafia = { ...base, porte_min_m2: "500", quantitativos: [
    { item: " Concreto de teste ", unidade: "m³", quantidade: "0100.0" },
    { item: "Mão de obra de teste", unidade: "h", quantidade: "50" },
  ] };
  assert.equal(conteudoSha256(lerObraModelo(outraGrafia)), conteudoSha256(lerObraModelo(base)));
  const alterado = { ...base, quantitativos: [{ item: "Concreto de teste", unidade: "m³", quantidade: "100.0001" }] };
  assert.notEqual(conteudoSha256(lerObraModelo(alterado)), conteudoSha256(lerObraModelo(base)));
});

test("ausência opcional fica null, nunca zero", () => {
  const semOpcionais = ficticio();
  delete semOpcionais.porte_max_m2;
  delete semOpcionais.area_m2;
  const modelo = lerObraModelo({ ...semOpcionais, fatores: [{ insumo: "Concreto", unidade: "m³", por_unidade: "m²", fator: "0.1" }] });
  assert.equal(modelo.porte_max_m2, null);
  assert.equal(modelo.area_m2, null);
  assert.equal(modelo.fatores[0].servico, null);
});

test("recusa decimal fora do formato, além da escala ou negativo, sem arredondar", () => {
  const base = ficticio();
  const lista = problemas({ ...base, porte_min_m2: 500, area_m2: "1000.00001", quantitativos: [
    { item: "A", unidade: "m³", quantidade: "-1" },
    { item: "B", unidade: "m³", quantidade: "1,5" },
    { item: "C", unidade: "m³", quantidade: "123456789012345" },
  ], fatores: [{ insumo: "X", unidade: "h", por_unidade: "m²", fator: "0.12345678901" }] });
  assert.deepEqual(lista, [
    "porte_min_m2: decimal não negativo em texto, com ponto (ex.: \"100.5\")",
    "area_m2: mais de 4 casas decimais",
    "quantitativos[0].quantidade: decimal não negativo em texto, com ponto (ex.: \"100.5\")",
    "quantitativos[1].quantidade: decimal não negativo em texto, com ponto (ex.: \"100.5\")",
    "quantitativos[2].quantidade: mais de 14 dígitos antes do ponto",
    "fatores[0].fator: mais de 10 casas decimais",
  ]);
});

test("recusa campo obrigatório ausente, unidade inválida, campo desconhecido, UF, código, mês e faixa de porte", () => {
  const base = ficticio();
  delete base.autorizacao_uso;
  const lista = problemas({ ...base, codigo: "Galpão Teste", uf: "XX", data_base: "2026-13", porte_min_m2: "900", porte_max_m2: "100",
    autorizacao: "sim", quantitativos: [{ item: "A", unidade: "", quantidade: "1" }, { item: "B", unidade: "u".repeat(21), quantidade: "1" }],
    fatores: [{ insumo: "X", unidade: "h", fator: "1", extra: 1 }] });
  assert.deepEqual(lista, [
    "autorizacao: campo desconhecido",
    "codigo: só minúsculas, dígitos e hífen (ex.: galpao-piso-teste)",
    "uf: sigla desconhecida (XX)",
    "porte_max_m2: menor que porte_min_m2",
    "data_base: mês AAAA-MM",
    "autorizacao_uso: obrigatório",
    "quantitativos[0].unidade: vazio",
    "quantitativos[1].unidade: mais de 20 caracteres",
    "fatores[0].extra: campo desconhecido",
    "fatores[0].por_unidade: obrigatório",
  ]);
});

test("exige ao menos um quantitativo e listas nos dois campos", () => {
  const base = ficticio();
  assert.deepEqual(problemas({ ...base, quantitativos: [] }), ["quantitativos: ao menos 1 linha(s)"]);
  assert.deepEqual(problemas({ ...base, fatores: undefined }), ["fatores: obrigatório, uma lista"]);
  assert.deepEqual(problemas([base]), ["o arquivo deve conter um objeto JSON"]);
});
