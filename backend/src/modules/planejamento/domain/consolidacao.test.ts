import assert from "node:assert/strict";
import { test } from "node:test";
import type { ValidarChaves } from "./assistente";
import { consolidar, type Origem } from "./consolidacao";

const validarChavesFalso: ValidarChaves = async (dados) => {
  if (typeof dados.tipologia !== "string" || !dados.tipologia) return { ok: false, campos: ["tipologia"] };
  return {
    ok: true,
    chaves: {
      tipologia: dados.tipologia, area: "area" in dados ? String(dados.area) : null,
      capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: null,
    },
  };
};

const A: Origem = { fonte: "anexo", anexo: 1, nome: "a.pdf" };
const B: Origem = { fonte: "anexo", anexo: 2, nome: "b.pdf" };

test("consolidar: tipologia em conflito fica fora dos campos e a busca usa o primeiro valor citado", async () => {
  const r = await consolidar(
    [{ origem: A, dados: { tipologia: "Galpão", area: 1000 } }, { origem: B, dados: { tipologia: "Silo", area: 1000 } }],
    { tipologia: "Armazém" }, "pedido", validarChavesFalso,
  );
  assert.equal(r.chaves.tipologia, "Galpão");
  assert.equal(r.chaves.area, "1000");
  assert.deepEqual(r.campos, { area: { valor: "1000", unidade: "m²", origens: [A, B] } });
  assert.deepEqual(r.pendencias, [{
    tipo: "conflito", campo: "tipologia", mensagem: "As fontes do pedido divergem em tipologia: confirme o valor.",
    valores: [{ valor: "Galpão", unidade: null, origem: A }, { valor: "Silo", unidade: null, origem: B }],
  }]);
});

test("consolidar: sem tipologia citada pelas fontes, a reserva do modelo entra nas chaves", async () => {
  const r = await consolidar([{ origem: A, dados: { area: 200 } }], { tipologia: "Galpão" }, "pedido", validarChavesFalso);
  assert.equal(r.chaves.tipologia, "Galpão");
  assert.deepEqual(r.campos.tipologia, { valor: "Galpão", unidade: null, origens: [] });
  assert.deepEqual(r.pendencias, []);
});
