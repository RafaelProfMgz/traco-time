import { expect, test } from "@playwright/test";
import { aplicarRespostas, atualizarSeMaisRecente, camposRefinados, chavesConfirmadas } from "../lib/refinamento";
import type { ChavesPedido, PendenciaDoPedido } from "../lib/tipos";

const VAZIO: ChavesPedido = {
  tipologia: null, area: null, comprimento: null, largura: null, altura: null,
  capacidade: null, cidade: null, uf: null, fundacao: null,
};
const galpao: ChavesPedido = { ...VAZIO, tipologia: "Barracão industrial", area: 1000 };
const doArquivo = { fonte: "anexo" as const, anexo: 1, nome: "memorial.pdf" };

test("responder só a UF conserva tipologia e área do turno anterior", () => {
  const { chaves, alterados, invalidos } = aplicarRespostas(galpao, { uf: "mt" });
  expect(chaves).toEqual({ ...galpao, uf: "MT" });
  expect(alterados).toEqual(["uf"]);
  expect(invalidos).toEqual([]);
});

test("corrigir a área para 1.200 m² troca só a área", () => {
  const { chaves, alterados } = aplicarRespostas({ ...galpao, uf: "MT" }, { area: "1.200 m²" });
  expect(chaves).toEqual({ ...galpao, uf: "MT", area: 1200 });
  expect(alterados).toEqual(["area"]);
});

test("resposta vazia, repetida ou ilegível não muda o pedido", () => {
  const { chaves, alterados, invalidos } = aplicarRespostas(galpao, { uf: "  ", area: "1.000", altura: "alto", capacidade: "0" });
  expect(chaves).toEqual(galpao);
  expect(alterados).toEqual([]);
  expect(invalidos).toEqual(["altura", "capacidade"]);
});

test("pedido novo parte de chaves vazias", () => {
  expect(aplicarRespostas(VAZIO, { uf: "PR" }).chaves).toEqual({ ...VAZIO, uf: "PR" });
});

test("chaves confirmadas vêm de campos; campo em conflito nunca conta como confirmado", () => {
  const conflito: PendenciaDoPedido = { tipo: "conflito", mensagem: "Áreas diferentes", campo: "area" };
  const chaves = chavesConfirmadas(
    { ...galpao, uf: "MT", cidade: "Sorriso" },
    {
      tipologia: { valor: "Barracão industrial", unidade: null, origens: [doArquivo] },
      area: { valor: "1000", unidade: "m²", origens: [] },
    },
    [conflito],
  );
  expect(chaves).toEqual({ ...VAZIO, tipologia: "Barracão industrial", cidade: "Sorriso" });
});

test("sem campos (busca sem IA) as chaves valem como vieram", () => {
  expect(chavesConfirmadas(galpao, undefined, [])).toEqual(galpao);
});

test("campo respondido ganha a origem da resposta e sai do conflito", () => {
  const anterior = {
    campos: { tipologia: { valor: "Barracão industrial", unidade: null, origens: [doArquivo] } },
    pendencias: [
      { tipo: "conflito", mensagem: "Áreas diferentes", campo: "area" },
      { tipo: "leitura_cortada", mensagem: "Só o início foi lido", origem: doArquivo },
    ] satisfies PendenciaDoPedido[],
  };
  const { campos, pendencias } = camposRefinados(anterior, { ...galpao, area: 1200 }, ["area"]);
  expect(campos.tipologia?.origens).toEqual([doArquivo]);
  expect(campos.area).toEqual({ valor: "1200", unidade: "m²", origens: [{ fonte: "pedido", nome: "Resposta do orçamentista" }] });
  expect(pendencias.map((p) => p.tipo)).toEqual(["leitura_cortada"]);
});

test("resposta atrasada de turno que não é o mais recente é ignorada", () => {
  const turnos = [{ id: "a", v: 1 }, { id: "b", v: 2 }];
  expect(atualizarSeMaisRecente(turnos, "a", (t) => ({ ...t, v: 9 }))).toBe(turnos);
  expect(atualizarSeMaisRecente(turnos, "b", (t) => ({ ...t, v: 9 }))).toEqual([{ id: "a", v: 1 }, { id: "b", v: 9 }]);
  expect(atualizarSeMaisRecente([], "a", (t) => t)).toEqual([]);
});
