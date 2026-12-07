import assert from "node:assert/strict";
import { test } from "node:test";
import { enxuto } from "./decimal";
import { RevisaoInvalida, lerMedida, lerNumero, lerRevisao, pedidoDasFontes, revisar } from "./pedido";

const EMPRESA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const numero = (texto: string) => {
  const lido = lerNumero(texto);
  return lido && enxuto(lido, 10).texto;
};

test("pedido: números em pt-BR viram decimal no servidor", () => {
  assert.deepEqual(
    ["1.000", "1000", "0,10", "0.10", "1.000,5", "1,000.5", "12.5", "1.500", "0.100", "1.234.567", "abc", "1,2,3", "-1"].map(numero),
    ["1000", "1000", "0.1", "0.1", "1000.5", "1000.5", "12.5", "1500", "0.1", "1234567", null, null, null],
  );
});

test("pedido: medidas convertidas para a unidade do campo, com o original guardado", () => {
  assert.deepEqual(lerMedida("area", "1.000 m²", undefined),
    { valor_original: "1.000", unidade_original: "m²", valor: "1000", unidade: "m²" });
  assert.deepEqual(lerMedida("espessura", "10", "cm"), { valor_original: "10", unidade_original: "cm", valor: "0.1", unidade: "m" });
  assert.deepEqual(lerMedida("espessura", 0.1, undefined), { valor_original: "0.1", unidade_original: null, valor: "0.1", unidade: "m" });
  assert.deepEqual(lerMedida("area", "2 ha", undefined)?.valor, "20000");
  assert.deepEqual(lerMedida("capacidade", "500", "kg")?.valor, "0.5");
  assert.equal(lerMedida("area", "10", "m"), null);
  assert.equal(lerMedida("altura", -1, undefined), null);
  assert.equal(lerMedida("altura", "2000000", "m"), null);
  assert.equal(lerMedida("altura", "10 cm", "m"), null);
});

const fonte = (texto: string, dados: Record<string, unknown>) => ({ origem: { fonte: "pedido" as const }, texto, dados });

test("pedido: valor que não aparece no texto da fonte é inferido; campo sem fonte é lacuna", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT", area: 500 })], EMPRESA);
  assert.equal(pedido.campos.tipologia?.natureza, "declarado");
  assert.deepEqual(pedido.campos.tipologia?.origem, { fonte: "pedido", trecho: "Galpão em MT" });
  assert.deepEqual(pedido.campos.area, {
    valor_original: "500", unidade_original: null, valor: "500", unidade: "m²", natureza: "inferido", origem: { fonte: "pedido" },
  });
  assert.deepEqual(pedido.lacunas, ["cidade", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"]);
  assert.match(pedido.revisao_id, /^[0-9a-f]{64}$/);
  assert.equal(pedido.revisao_anterior, null);
});

test("pedido: a revisão de uma empresa não confere em outra", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT" })], EMPRESA);
  assert.deepEqual(lerRevisao(structuredClone(pedido), EMPRESA), pedido);
  assert.throws(() => revisar(pedido, { uf: { valor: "GO" } }, undefined, OUTRA),
    (erro) => erro instanceof RevisaoInvalida && erro.loc.join(".") === "body.revisao.revisao_id");
});

test("pedido: correção inválida ou campo desconhecido é recusado com o local do erro", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT" })], EMPRESA);
  const local = (correcoes: unknown) => {
    try {
      revisar(pedido, correcoes, undefined, EMPRESA);
    } catch (erro) {
      return erro instanceof RevisaoInvalida ? erro.loc.join(".") : "outro";
    }
    return "aceito";
  };
  assert.equal(local({ area: { valor: "dez" } }), "body.correcoes.area.valor");
  assert.equal(local({ uf: { valor: "Mato Grosso" } }), "body.correcoes.uf.valor");
  assert.equal(local({ preco: { valor: 1 } }), "body.correcoes.preco");
  assert.equal(local({ area: { valor: "1.200", unidade: "m²" } }), "aceito");
});

test("pedido: apagar um campo devolve a lacuna e invalida os dependentes", () => {
  const pedido = pedidoDasFontes([fonte("Galpão de 1.000 m² em MT", { tipologia: "Galpão", uf: "MT", area: 1000 })], EMPRESA);
  const { pedido: novo, invalidados } = revisar(pedido, { area: null }, undefined, EMPRESA);
  assert.equal(novo.campos.area, null);
  assert.ok(novo.lacunas.includes("area"));
  assert.deepEqual(invalidados, ["semelhantes", "volume", "itens_por_m2"]);
});
