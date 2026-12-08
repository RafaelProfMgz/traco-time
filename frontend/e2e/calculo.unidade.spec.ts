import { expect, test } from "@playwright/test";
import {
  coberturaDoServico,
  dataDeHoje,
  levarAoRascunho,
  linhasDoCalculo,
  servicosParaRecalcular,
  validarAjuste,
  type CalculoDeServicos,
  type InsumoCalculado,
  type ServicoCalculado,
} from "../lib/calculo";
import { coberturaDasLinhas, textoDaCobertura } from "../lib/cobertura";

const insumo = (codigo: string, quantidade: string, preco: string | null): InsumoCalculado => ({
  tipo: "material",
  codigo,
  descricao: `Insumo ${codigo}`,
  unidade: "m³",
  quantidade,
  origens: [],
  preco_unitario: preco,
});

const servico = (codigo: string, insumos: InsumoCalculado[], chave: string | null = null): ServicoCalculado => ({
  codigo,
  medicao: "area_x_espessura",
  quantidade_calculada: "100.0000",
  quantidade_adotada: "100.0000",
  unidade: "m³",
  formula: "area × espessura",
  conta: "1000 × 0,1",
  parametros: [],
  ajuste_manual: null,
  origem: null,
  custo_pela: "insumos",
  insumos,
  horas_por_especialidade: [],
  chave_medicao: chave,
  recalculo: null,
  pendencias: [],
});

const calculo = (geracao: string, servicos: ServicoCalculado[]): CalculoDeServicos => ({
  geracao_id: geracao,
  revisao_id: "r".repeat(64),
  data_base: "2026-12-01",
  servicos,
  afetados: [],
});

test("ajuste manual vira decimal do contrato e exige justificativa", () => {
  expect(validarAjuste("1.234,5", "Área medida em campo")).toEqual({ ajuste: { quantidade: "1234.5", justificativa: "Área medida em campo" } });
  expect(validarAjuste("0012", "  ok!  ")).toEqual({ ajuste: { quantidade: "12", justificativa: "ok!" } });
  expect(validarAjuste("12,5", "  ")).toEqual({ erro: "Explique por que a quantidade adotada é diferente da calculada." });
  expect(validarAjuste("abc", "motivo")).toEqual({ erro: "Informe a quantidade adotada (ex.: 12,5)." });
  expect(validarAjuste("-3", "motivo")).toHaveProperty("erro");
  expect(validarAjuste("1,1234567", "motivo")).toEqual({ erro: "A quantidade pode ter até 6 casas decimais." });
  expect(validarAjuste("1234567890123", "motivo")).toEqual({ erro: "A quantidade pode ter até 12 dígitos antes da vírgula." });
});

test("zero adotado é quantidade válida", () => {
  expect(validarAjuste("0", "serviço não se aplica")).toEqual({ ajuste: { quantidade: "0", justificativa: "serviço não se aplica" } });
});

test("mesmo geracao_id não entra de novo no rascunho; outro substitui", () => {
  const a = calculo("a".repeat(64), [servico("PISO", [insumo("C1", "100", "10")])]);
  const repetido = calculo("a".repeat(64), [servico("PISO", [insumo("C1", "100", "10")])]);
  const b = calculo("b".repeat(64), [servico("PISO", [insumo("C1", "200", "10")])]);
  expect(levarAoRascunho(null, a)).toEqual({ calculo: a, situacao: "incluido" });
  expect(levarAoRascunho(a, repetido)).toEqual({ calculo: a, situacao: "ja_no_rascunho" });
  expect(levarAoRascunho(a, b)).toEqual({ calculo: b, situacao: "substituido" });
  expect(linhasDoCalculo(levarAoRascunho(a, repetido).calculo)).toHaveLength(1);
});

test("linhas do cálculo levam quantidade e preço como texto; sem preço fica nulo", () => {
  const c = calculo("c".repeat(64), [servico("PISO", [insumo("C1", "100.0000", "450.00"), insumo("A1", "5.0000", null)])]);
  expect(linhasDoCalculo(c).map((l) => [l.quantidade, l.custoUnitario])).toEqual([["100.0000", "450.00"], ["5.0000", null]]);
});

test("cobertura do serviço usa a regra central: insumo sem preço fica pendente", () => {
  const s = servico("PISO", [insumo("C1", "100", "450.00"), insumo("A1", "5", null)]);
  const texto = textoDaCobertura(coberturaDoServico(s)).completo.replace(/\u00a0/g, " ");
  expect(texto).toBe("Subtotal conhecido: R$ 45.000,00 · 1 item pendente");
});

test("composição fechada usa o preço por unidade adotada e deixa os insumos para conferência", () => {
  const fechado: ServicoCalculado = {
    ...servico("PISO", [{ ...insumo("C1", "1", "80.00"), entra_no_custo: false }]),
    custo_pela: "composicao",
    quantidade_adotada: "2.0000",
    preco_composicao: { codigo: "PISO", unidade: "m³", preco_unitario: "60.00" },
  };
  const c = calculo("e".repeat(64), [fechado]);
  expect(linhasDoCalculo(c).map((linha) => [linha.chave, linha.quantidade, linha.custoUnitario])).toEqual([
    ["PISO|composicao", "2.0000", "60.00"],
  ]);
  expect(coberturaDoServico(fechado)).toEqual({ estado: "completo", precificados: 1, pendentes: 0, valor: "120.00" });
  expect(coberturaDoServico({ ...fechado, preco_composicao: null })).toEqual({
    estado: "sem_preco", precificados: 0, pendentes: 1, valor: null,
  });
  expect(coberturaDoServico({ ...fechado, quantidade_adotada: null }).valor).toBeNull();
});

test("serviço sem composição entra na cobertura como pendência", () => {
  const pendente: ServicoCalculado = {
    ...servico("PISO", []),
    custo_pela: null,
    pendencias: [{ tipo: "composicao_ausente", servico: "PISO", composicao: null, item: null, campo: null, mensagem: "Composição ausente" }],
  };
  expect(coberturaDoServico(pendente)).toEqual({ estado: "sem_preco", precificados: 0, pendentes: 1, valor: null });
});

test("a prévia soma os custos já arredondados na API para as linhas calculadas", () => {
  const linha = (codigo: string) => ({ ...insumo(codigo, "1", "0.0050"), custo: "0.00" });
  const c = calculo("f".repeat(64), [servico("PISO", [linha("A"), linha("B")])]);
  expect(coberturaDasLinhas(linhasDoCalculo(c))).toEqual({
    estado: "completo", precificados: 2, pendentes: 0, valor: "0.00",
  });
});

test("recálculo leva a chave de medição anterior de cada serviço", () => {
  const anterior = calculo("d".repeat(64), [servico("PISO", [], "1".repeat(64)), servico("MOB", [], null)]);
  expect(servicosParaRecalcular([{ codigo: "PISO" }, { codigo: "MOB" }, { codigo: "NOVO" }], anterior)).toEqual([
    { codigo: "PISO", chave_medicao_anterior: "1".repeat(64) },
    { codigo: "MOB", chave_medicao_anterior: null },
    { codigo: "NOVO", chave_medicao_anterior: null },
  ]);
});

test("data-base de hoje no fuso local", () => {
  expect(dataDeHoje(new Date(2026, 11, 8, 23, 30))).toBe("2026-12-08");
});
