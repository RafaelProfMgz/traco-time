import assert from "node:assert/strict";
import { test } from "node:test";
import { calcularIndicadores, type ItemParaIndicador, type ObraParaIndicador } from "./indicador-historico";

const obra = (id: number, area_m2: string | null, itens: [string, string | null, string | null][]): ObraParaIndicador => ({
  origem: "privada", obra_id: id, modelo_versao_id: null, nome: `Obra fictícia ${id}`, area_m2,
  itens: itens.map(([descricao, unidade, quantidade]): ItemParaIndicador => ({ descricao, unidade, quantidade })),
});

const por = (indicadores: ReturnType<typeof calcularIndicadores>, chave: string) =>
  indicadores.find((i) => i.chave === chave) ?? assert.fail(`sem ${chave}`);

test("indicador: piso por área de piso, com obras usadas, mediana, média e dispersão", () => {
  const r = calcularIndicadores([
    obra(1, "1000", [["Piso industrial e=12cm", "m³", "120"]]),
    obra(2, "2000", [["Piso industrial", "m3", "200"], ["Piso industrial (acabamento)", "m³", "40"]]),
    obra(3, "500", [["Piso de concreto", "m³", "50"]]),
  ]);
  const piso = por(r, "piso-industrial|m³");
  assert.equal(piso.situacao, "calculado");
  assert.equal(piso.denominador, "area_piso");
  assert.equal(piso.unidade_indicador, "m³/m²");
  assert.equal(piso.amostra, 3);
  assert.deepEqual(piso.obras_usadas.map((u) => [u.obra_id, u.quantidade, u.denominador, u.indicador]), [
    [1, "120", "1000", "0.12"], [2, "240", "2000", "0.12"], [3, "50", "500", "0.1"],
  ]);
  assert.equal(piso.indicador, "0.12");
  assert.equal(piso.media, "0.113333");
  assert.deepEqual(piso.dispersao, { minimo: "0.1", maximo: "0.12" });
  assert.equal(piso.motivo, null);
});

test("indicador: duplicar a área com espessura constante mantém o indicador", () => {
  const um = por(calcularIndicadores([obra(1, "1000", [["Piso", "m³", "100"]])]), "piso-industrial|m³");
  const dobro = por(calcularIndicadores([obra(1, "2000", [["Piso", "m³", "200"]])]), "piso-industrial|m³");
  assert.equal(um.indicador, dobro.indicador);
  assert.equal(um.dispersao, null);
});

test("indicador: aço e fôrma pelo volume de concreto estrutural; t vira kg; lastro e piso não contam no volume", () => {
  const r = calcularIndicadores([
    obra(1, "1000", [
      ["Concreto fck 30 MPa", "m³", "50"], ["Concreto magro (lastro)", "m³", "10"], ["Piso de concreto", "m³", "100"],
      ["Aço CA-50", "t", "4.5"], ["Fôrma de madeira", "m²", "300"],
    ]),
  ]);
  const aco = por(r, "aco-ca50|kg");
  assert.deepEqual([aco.denominador, aco.unidade_indicador, aco.obras_usadas[0].denominador, aco.indicador], ["volume_concreto", "kg/m³", "50", "90"]);
  assert.equal(por(r, "forma-madeira|m²").indicador, "6");
});

test("indicador: estaca em metros pelo número de peças do mesmo serviço", () => {
  const r = calcularIndicadores([
    obra(1, "1000", [["Estaca hélice contínua", "m", "1200"], ["Estaca hélice contínua", "un", "100"]]),
    obra(2, "1000", [["Estaca hélice contínua", "m", "900"]]),
  ]);
  const estaca = por(r, "estaca-helice|m");
  assert.deepEqual([estaca.denominador, estaca.indicador, estaca.amostra], ["pecas", "12", 1]);
  assert.deepEqual(estaca.obras_sem_denominador.map((o) => [o.obra_id, o.quantidade, o.motivo]), [
    [2, "900", "obra sem o número de peças (un) deste serviço nos itens"],
  ]);
  assert.equal(por(r, "estaca-helice|un").situacao, "sem_denominador");
});

test("indicador: mobilização e verba são custo fixo, nunca extrapolados pela área", () => {
  const r = calcularIndicadores([obra(1, "1000", [["Mobilização de equipamentos", "vb", "1"], ["Instalação do canteiro", "m²", "200"]])]);
  for (const chave of ["mobilizacao-de-equipamentos|vb", "instalacao-do-canteiro|m²"]) {
    const fixo = por(r, chave);
    assert.equal(fixo.situacao, "custo_fixo");
    assert.equal(fixo.indicador, null);
    assert.equal(fixo.denominador, null);
    assert.match(fixo.motivo ?? "", /custo fixo/);
  }
});

test("indicador: sem denominador pertinente ou sem amostra volta o motivo, nunca zero", () => {
  const r = calcularIndicadores([
    obra(1, null, [["Telha metálica trapezoidal", "m²", "1100"], ["Escavação mecânica", "m³", "300"], ["Pintura epóxi", "m²", "900"]]),
    obra(2, "0", [["Telha trapezoidal", "m²", "800"], ["Aço CA-60", "kg", "500"]]),
  ]);
  const telha = por(r, "telha-trapezoidal|m²");
  assert.deepEqual([telha.situacao, telha.indicador, telha.media, telha.amostra], ["amostra_vazia", null, null, 0]);
  assert.equal(telha.obras_sem_denominador.length, 2);
  assert.match(telha.motivo ?? "", /área de piso/);
  for (const chave of ["escavacao|m³", "pintura-epoxi|m²"]) {
    assert.deepEqual([por(r, chave).situacao, por(r, chave).indicador], ["sem_denominador", null]);
  }
  assert.equal(por(r, "aco-ca60|kg").situacao, "amostra_vazia");
});

test("indicador: unidade fora da regra do serviço e item sem quantidade não extrapolam", () => {
  const r = calcularIndicadores([obra(1, "1000", [["Aço CA-50", "un", "30"], ["Piso", "m³", null]])]);
  assert.equal(por(r, "aco-ca50|un").situacao, "sem_denominador");
  assert.equal(r.some((i) => i.chave.startsWith("piso")), false);
  assert.deepEqual(calcularIndicadores([]), []);
});
