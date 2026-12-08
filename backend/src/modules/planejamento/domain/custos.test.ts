import assert from "node:assert/strict";
import { test } from "node:test";
import { custearServicos, linhasParaPrecificar, type PrecoResolvido, type PrecosResolvidos } from "./custos";
import { pedidoDasFontes } from "./pedido";
import { calcularServicos, lerPedidoDeCalculo, type Composicao, type ItemComposicao } from "./servicos";

const SEGREDO = "segredo-dos-testes-de-unidade-da-revisao";
const EMPRESA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** O gabarito da seção 5: piso de 1.000 m² × 0,10 m, 1 m³ de concreto e 0,5 h por m³, concreto a 300,00/m³ e hora a 40,00. */
const pedido = pedidoDasFontes([{
  origem: { fonte: "pedido" }, texto: "Galpão de 1.000 m², piso de 0,10 m", dados: { area: "1.000 m²", espessura: "0,10 m" },
}], EMPRESA, SEGREDO);

const item = (campos: Partial<ItemComposicao> & Pick<ItemComposicao, "tipo" | "codigo" | "unidade" | "coeficiente">): ItemComposicao => ({
  descricao: campos.codigo, especialidade: null, perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null, ...campos,
});
const piso = (usa_custo: Composicao["usa_custo"]): Composicao => ({
  id: "00000000-0000-4000-8000-000000000011", versao: 1, codigo: "PISO-TESTE", descricao: "Concretagem de piso de teste", unidade: "m³",
  origem: "comum", vigente_desde: "2026-01-01", usa_custo, itens: [
    item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m³", coeficiente: "1.0000", perda_pct: "0" }),
    item({ tipo: "mao_de_obra", codigo: "MO-TESTE", unidade: "h", coeficiente: "0.5000", especialidade: "concreteiro" }),
  ],
});

const precificado = (preco: string | null): PrecoResolvido => ({
  situacao: "precificado", motivo: "codigo_unidade", detalhe: "tabela própria: vigência de 2026-01-01.", preco_unitario: preco,
  fonte: "tabela_propria", vigente_desde: "2026-01-01",
});
const PENDENTE: PrecoResolvido = {
  situacao: "pendente", motivo: "sem_preco", detalhe: "tabela própria: nenhum preço para o item.", preco_unitario: null, fonte: null, vigente_desde: null,
};

function custear(composicao: Composicao, precos: Record<string, PrecoResolvido> | null, podeVer = true) {
  const calculo = calcularServicos(pedido, lerPedidoDeCalculo({
    data_base: "2026-01-15", servicos: [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }],
  }), new Map([[composicao.codigo, composicao]]), EMPRESA);
  const linhas = linhasParaPrecificar(calculo);
  const resolvidos: PrecosResolvidos | null = precos && {
    fontes: ["tabela_propria", "fornecedor"], pode_ver_precos: podeVer,
    linhas: linhas.map(({ codigo }) => {
      const achado = precos[codigo] ?? PENDENTE;
      return podeVer ? achado : { ...achado, preco_unitario: null };
    }),
  };
  return { linhas, resultado: custearServicos(calculo, linhas, resolvidos, ["tabela_propria", "fornecedor"]).servicos[0] };
}

const PRECOS = { "CONCRETO-TESTE": precificado("300.00"), "MO-TESTE": precificado("40.00") };

test("gabarito: 100 m³ × 300,00 + 50 h × 40,00 = 30000.00 + 2000.00 = 32000.00", () => {
  const { resultado } = custear(piso("filhos"), PRECOS);
  assert.deepEqual(resultado.insumos.map(({ codigo, quantidade, preco_unitario, custo, fonte, vigencia, motivo, entra_no_custo }) =>
    [codigo, quantidade, preco_unitario, custo, fonte, vigencia, motivo, entra_no_custo]), [
    ["CONCRETO-TESTE", "100.0000", "300.00", "30000.00", "tabela_propria", "2026-01-01", "codigo_unidade", true],
    ["MO-TESTE", "50.0000", "40.00", "2000.00", "tabela_propria", "2026-01-01", "codigo_unidade", true],
  ]);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], ["32000.00", 2, 0]);
  assert.equal(resultado.preco_composicao, null);
  assert.deepEqual(resultado.pendencias, []);
});

test("gabarito sem o preço da hora: as 50 h ficam, o subtotal conhecido é 30000.00 e a hora vira 1 pendência", () => {
  const { resultado } = custear(piso("filhos"), { "CONCRETO-TESTE": precificado("300.00") });
  const hora = resultado.insumos[1];
  assert.deepEqual([hora.quantidade, hora.situacao_preco, hora.preco_unitario, hora.custo, hora.motivo], ["50.0000", "pendente", null, null, "sem_preco"]);
  assert.deepEqual(resultado.horas_por_especialidade, [{ especialidade: "concreteiro", horas: "50.0000" }]);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], ["30000.00", 1, 1]);
  assert.deepEqual(resultado.pendencias, [{
    tipo: "preco_pendente", servico: "PISO-TESTE", composicao: "PISO-TESTE", item: "MO-TESTE", campo: null,
    mensagem: "tabela própria: nenhum preço para o item.",
  }]);
});

test("nenhuma linha com preço: o subtotal é nulo, nunca zero; zero confirmado conta como precificado", () => {
  assert.equal(custear(piso("filhos"), {}).resultado.custo_direto_conhecido, null);
  const { resultado } = custear(piso("filhos"), { "CONCRETO-TESTE": precificado("0.00"), "MO-TESTE": precificado("40.00") });
  assert.deepEqual([resultado.insumos[0].custo, resultado.custo_direto_conhecido, resultado.itens_precificados], ["0.00", "2000.00", 2]);
});

test("composição fechada no topo: custo = quantidade × preço da composição; os insumos ficam para conferência, sem dupla soma", () => {
  const { linhas, resultado } = custear(piso("fechado"), { ...PRECOS, "PISO-TESTE": precificado("320.00") });
  assert.deepEqual(linhas.map(({ codigo, unidade }) => [codigo, unidade]), [["CONCRETO-TESTE", "m³"], ["MO-TESTE", "h"], ["PISO-TESTE", "m³"]]);
  assert.equal(resultado.custo_pela, "composicao");
  assert.deepEqual(resultado.insumos.map(({ custo, entra_no_custo }) => [custo, entra_no_custo]), [["30000.00", false], ["2000.00", false]]);
  assert.deepEqual(resultado.preco_composicao && [resultado.preco_composicao.codigo, resultado.preco_composicao.preco_unitario, resultado.preco_composicao.custo],
    ["PISO-TESTE", "320.00", "32000.00"]);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], ["32000.00", 1, 0]);
});

test("composição fechada sem preço próprio: fica pendente e não cai na soma dos insumos", () => {
  const { resultado } = custear(piso("fechado"), PRECOS);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], [null, 0, 1]);
  assert.deepEqual(resultado.pendencias.map(({ tipo, item }) => [tipo, item]), [["preco_pendente", "PISO-TESTE"]]);
});

test("sem preco:ver: preço, custo e subtotal nulos; situação, fonte, vigência e motivo ficam", () => {
  const { resultado } = custear(piso("filhos"), PRECOS, false);
  assert.deepEqual(resultado.insumos.map(({ situacao_preco, preco_unitario, custo, fonte }) => [situacao_preco, preco_unitario, custo, fonte]), [
    ["precificado", null, null, "tabela_propria"], ["precificado", null, null, "tabela_propria"],
  ]);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], [null, 2, 0]);
  assert.deepEqual(resultado.pendencias, []);
});

test("sem permissão para precificar: linhas sem_permissao, uma pendência por serviço e nenhum valor", () => {
  const { resultado } = custear(piso("filhos"), null);
  assert.deepEqual(resultado.insumos.map(({ situacao_preco, motivo }) => [situacao_preco, motivo]), [["sem_permissao", null], ["sem_permissao", null]]);
  assert.deepEqual([resultado.custo_direto_conhecido, resultado.itens_precificados, resultado.itens_pendentes], [null, 0, 2]);
  assert.deepEqual(resultado.pendencias.map(({ tipo }) => tipo), ["preco_sem_permissao"]);
});

test("linhas a precificar: o mesmo código e unidade de vários serviços vai uma vez só", () => {
  const calculo = calcularServicos(pedido, lerPedidoDeCalculo({
    data_base: "2026-01-15", servicos: [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }, { codigo: "PISO-B", medicao: "area_x_espessura" }],
  }), new Map([["PISO-TESTE", piso("filhos")], ["PISO-B", { ...piso("filhos"), codigo: "PISO-B" }]]), EMPRESA);
  assert.deepEqual(linhasParaPrecificar(calculo).map(({ codigo }) => codigo), ["CONCRETO-TESTE", "MO-TESTE"]);
});
