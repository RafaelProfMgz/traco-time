import assert from "node:assert/strict";
import { test } from "node:test";
import { lerPedidoDeRevisao } from "./revisoes.schema";

const CHAVE = "11111111-1111-4111-8111-11111111AAAA";

const servico = {
  codigo: "PISO", medicao: "area_x_espessura", quantidade_calculada: "100.0000", quantidade_adotada: "100.0000", unidade: "m³",
  formula: "área × espessura", conta: "1000 × 0,10", parametros: [{ campo: "area", valor: "1000", unidade: "m²", natureza: "confirmado" }],
  ajuste_manual: null,
  origem: { composicao_id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", codigo: "PISO", descricao: "Piso", versao: 1, origem: "comum", unidade: "m³", vigente_desde: "2026-01-01", usa_custo: "filhos" },
  custo_pela: "insumos",
  insumos: [{ tipo: "material", codigo: "concreto", descricao: "Concreto", unidade: "m³", quantidade: "100.0000",
    origens: [{ composicao: "PISO", composicao_versao: 1, coeficiente: "1.0000000000", perda_pct: "0", perda_aplicada: false, quantidade: "100.0000" }] }],
  horas_por_especialidade: [{ especialidade: null, horas: "50.0000" }], chave_medicao: "f".repeat(64), recalculo: null, pendencias: [],
  campo_novo_do_e3: "ignorado",
};

test("corpo mínimo: só chave e estado; o resto vem null e os serviços, vazios", () => {
  assert.deepEqual(lerPedidoDeRevisao({ chave_idempotencia: CHAVE, estado: "aprovada" }), { ok: true, valor: {
    chave_idempotencia: CHAVE.toLowerCase(), estado: "aprovada", escopo: null, exclusoes: null, premissas: null, bdi_pct: null,
    data_base: null, rascunho_versao: null, servicos: [],
  } });
});

test("BDI em duas casas, textos aparados (vazio vira null) e o serviço do E3 copiado sem os campos desconhecidos", () => {
  const lido = lerPedidoDeRevisao({
    chave_idempotencia: CHAVE, estado: "preliminar", bdi_pct: 10, escopo: "  Piso  ", exclusoes: "   ", servicos: [servico],
  });
  assert.ok(lido.ok);
  assert.deepEqual([lido.valor.bdi_pct, lido.valor.escopo, lido.valor.exclusoes], ["10.00", "Piso", null]);
  const esperado: Record<string, unknown> = { ...servico };
  delete esperado.campo_novo_do_e3;
  assert.deepEqual(lido.valor.servicos, [esperado]);
});

test("422 em lista: campos obrigatórios, estado, BDI com 3 casas, versão e decimal do serviço", () => {
  const lido = lerPedidoDeRevisao({
    estado: "emitida", bdi_pct: "10.005", rascunho_versao: "XYZ",
    servicos: [{ ...servico, insumos: [{ ...servico.insumos[0], quantidade: "1,5" }] }],
  });
  assert.ok(!lido.ok);
  assert.deepEqual(lido.detail.map((f) => [(f as { type: string }).type, (f as { loc: unknown[] }).loc.join(".")]), [
    ["missing", "body.chave_idempotencia"],
    ["literal_error", "body.estado"],
    ["decimal_max_places", "body.bdi_pct"],
    ["string_pattern_mismatch", "body.rascunho_versao"],
    ["string_pattern_mismatch", "body.servicos.0.insumos.0.quantidade"],
  ]);
  assert.equal(lerPedidoDeRevisao(undefined).ok, false);
  assert.equal(lerPedidoDeRevisao({ chave_idempotencia: CHAVE, estado: "aprovada", servicos: new Array(51).fill(servico) }).ok, false);
});

test("composicao_id da origem é uuid em texto: válido passa, inteiro ou texto qualquer dá 422", () => {
  assert.ok(lerPedidoDeRevisao({ chave_idempotencia: CHAVE, estado: "aprovada", servicos: [servico] }).ok);
  for (const composicao_id of ["nao-e-uuid", 3]) {
    const lido = lerPedidoDeRevisao({
      chave_idempotencia: CHAVE, estado: "aprovada", servicos: [{ ...servico, origem: { ...servico.origem, composicao_id } }],
    });
    assert.ok(!lido.ok);
    assert.deepEqual(lido.detail.map((f) => (f as { loc: unknown[] }).loc.join(".")), ["body.servicos.0.origem.composicao_id"]);
  }
});
