import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TotalForaDoLimite } from "./orcamento";
import { fecharRevisao, paraLeitor, precoComBdi, type LinhaDoRascunho, type RevisaoGravada } from "./revisao";

const gabarito = JSON.parse(readFileSync("../docs/api/fixtures/gabarito-piso/gabarito-piso.json", "utf8"));

const linha = (descricao: string, quantidade: string, custo: string | null, estatistica_custo: string | null = "manual"): LinhaDoRascunho => ({
  item_id: `00000000-0000-4000-8000-${String(descricao.length).padStart(12, "0")}`, descricao, unidade: "un", quantidade,
  custo_unitario: custo, estatistica: "manual", estatistica_custo: custo === null ? null : estatistica_custo, ajustado: false,
  justificativa_ajuste: null, n_obras: null, origens: [],
});

const gravada = (rascunho: LinhaDoRascunho[], bdi: string | null): RevisaoGravada => ({
  id: "r", numero: 1, orcamento_id: "o", orcamento_codigo: "ORC-2026-0001", titulo: "Piso", estado: "preliminar",
  criada_em: "2026-12-08T12:00:00Z", responsavel: { id: "u", nome: "Fulana" }, data_base: null, escopo: null, exclusoes: null,
  premissas: null, rascunho_versao: "0".repeat(64), servicos: [], bdi_pct: bdi, ...fecharRevisao(rascunho, bdi),
});

for (const caso of gabarito.cobertura_b3.casos as {
  id: string; pode_ver_precos: boolean; itens: { descricao: string; quantidade: string; custo_unitario: string | null }[];
  esperado: { valor: string | null; situacao: string; itens_precificados?: number; itens_total: number; pendencias?: number };
}[]) {
  test(`B3 ${caso.id}: cobertura e subtotal da revisão seguem a tabela`, () => {
    const rascunho = caso.itens.map((i) => linha(i.descricao, i.quantidade, i.custo_unitario));
    const revisao = paraLeitor(gravada(rascunho, null), caso.pode_ver_precos, true);
    const { cobertura } = revisao;
    assert.equal(cobertura.itens_precificados + cobertura.itens_pendentes, caso.esperado.itens_total);
    if (caso.pode_ver_precos) {
      assert.equal(cobertura.estado, caso.esperado.situacao);
      assert.equal(cobertura.itens_precificados, caso.esperado.itens_precificados);
      assert.equal(cobertura.itens_pendentes, caso.esperado.pendencias);
      assert.equal(revisao.custo_direto_conhecido, caso.esperado.valor);
      assert.equal(revisao.custo_direto, cobertura.estado === "completo" ? caso.esperado.valor : null);
      assert.equal(revisao.pendencias.filter((p) => p.tipo === "preco_ausente").length, caso.esperado.pendencias);
    } else {
      assert.deepEqual([revisao.custo_direto, revisao.custo_direto_conhecido, revisao.preco_final, revisao.pode_ver_precos],
        [caso.esperado.valor, null, null, false]);
      assert.deepEqual(revisao.linhas.map((l) => [l.quantidade, l.preco_unitario, l.custo]),
        caso.itens.map((i) => [i.quantidade, null, null]));
    }
  });
}

const piso = (precoDaHora: string | null) => {
  const preco = (insumo: string) => gabarito.precos.itens.find((i: { insumo: string }) => i.insumo === insumo).valor as string;
  return [
    linha("Concreto de teste", gabarito.esperado.concreto_m3, preco("insumo-concreto-teste"), "mediana"),
    linha("Mão de obra de teste", gabarito.esperado.mao_de_obra_h, precoDaHora),
  ];
};

test("gabarito: custo direto 32000.00 e BDI de 10% aplicado uma vez dá 35200.00", () => {
  const fechada = fecharRevisao(piso("40.00"), "10.00");
  assert.deepEqual(fechada.cobertura, { estado: "completo", itens_precificados: 2, itens_pendentes: 0 });
  assert.deepEqual(fechada.linhas.map((l) => [l.custo, l.fonte]), [["30000.00", "historico"], ["2000.00", "manual"]]);
  assert.equal(fechada.custo_direto, gabarito.esperado.custo_direto);
  assert.equal(fechada.custo_direto_conhecido, "32000.00");
  assert.equal(fechada.preco_final, gabarito.esperado.preco_final);
  assert.deepEqual(fechada.pendencias, []);
});

test("gabarito sem preço da hora: custo direto e preço final null, subtotal conhecido 30000.00 e uma pendência", () => {
  const fechada = fecharRevisao(piso(null), "10.00");
  const esperado = gabarito.caso_sem_preco_da_hora.esperado;
  assert.equal(fechada.cobertura.estado, "parcial");
  assert.equal(fechada.linhas[1].quantidade, esperado.mao_de_obra_h);
  assert.deepEqual([fechada.linhas[1].preco_unitario, fechada.linhas[1].custo, fechada.linhas[1].fonte], [null, null, null]);
  assert.equal(fechada.custo_direto, esperado.total_completo);
  assert.equal(fechada.custo_direto_conhecido, esperado.subtotal_conhecido);
  assert.equal(fechada.preco_final, esperado.preco_final);
  assert.equal(fechada.pendencias.length, esperado.pendencias);
  assert.deepEqual(fechada.pendencias[0], { tipo: "preco_ausente", mensagem: "Sem preço unitário: Mão de obra de teste", linha: 2 });
});

const servicoPiso = { codigo: "PISO", pendencias: [{ tipo: "medida_inferida", mensagem: "Espessura inferida" }] };

const custoDaLinhaDeTeste = (quantidade: string, custo: string | null) =>
  custo === null ? null : fecharRevisao([linha("x", quantidade, custo)], null).linhas[0].custo;

const doServicoPiso = (linhas: LinhaDoRascunho[]) => linhas.map((l): LinhaDoRascunho => ({
  ...l, planejamento: {
    servico_codigo: "PISO", item_codigo: l.descricao, fonte: "tabela_propria", vigencia: "2026-12-01",
    custo: custoDaLinhaDeTeste(l.quantidade, l.custo_unitario),
  },
}));

test("sem BDI o preço final fica em aberto e vira pendência; as pendências dos serviços entram com o código", () => {
  const fechada = fecharRevisao(doServicoPiso(piso("40.00")), null, [servicoPiso]);
  assert.equal(fechada.custo_direto, "32000.00");
  assert.equal(fechada.preco_final, null);
  assert.deepEqual(fechada.pendencias.map((p) => [p.tipo, p.servico]), [["bdi_ausente", undefined], ["medida_inferida", "PISO"]]);
});

test("serviço calculado sem linha no rascunho conta como pendente: custo direto null, subtotal conhecido mantido", () => {
  const fechada = fecharRevisao(piso("40.00"), "10.00", [servicoPiso]);
  assert.deepEqual(fechada.cobertura, { estado: "parcial", itens_precificados: 2, itens_pendentes: 1 });
  assert.equal(fechada.custo_direto, null);
  assert.equal(fechada.custo_direto_conhecido, "32000.00");
  assert.equal(fechada.preco_final, null);
});

test("BDI zero mantém o custo direto; total fora de numeric(16, 2) lança TotalForaDoLimite", () => {
  assert.equal(precoComBdi("32000.00", "0.00"), "32000.00");
  assert.equal(precoComBdi("0.01", "50.00"), "0.02");
  assert.throws(() => fecharRevisao([linha("Grande", "999999999999.9999", "999999999999.9999")], null), TotalForaDoLimite);
});

test("sem projeto:ver os itens de planilha de origem saem vazios; com, ficam", () => {
  const rascunho = [{ ...linha("Concreto", "1.0000", "1.0000"), origens: [{
    nome_arquivo: "orc.xlsx", revisao: null, aba: "Orçamento", linha: 3, item_planilha_id: "7", obra_id: 1, obra_nome: "Obra",
  }] }];
  assert.equal(paraLeitor(gravada(rascunho, null), true, false).linhas[0].origem.itens_planilha.length, 0);
  assert.equal(paraLeitor(gravada(rascunho, null), true, true).linhas[0].origem.itens_planilha.length, 1);
});

test("vigência da linha: a da fonte escolhida, da origem gravada ou do mesmo item no cálculo; null sem preço ou sem fonte datada", () => {
  const calculadas = doServicoPiso(piso("40.00"));
  const semVigencia = calculadas.map((l) => ({ ...l, planejamento: { ...l.planejamento!, vigencia: null } }));
  const servico = {
    ...servicoPiso, quantidade_adotada: null, origem: null, preco_composicao: null,
    insumos: [
      { codigo: "Concreto de teste", unidade: "un", descricao: "Concreto de teste", quantidade: "1", entra_no_custo: true,
        preco_unitario: "1", custo: "1", fonte: "tabela_propria", vigencia: "2026-11-01" },
    ],
  };
  assert.deepEqual(fecharRevisao(calculadas, null).linhas.map((l) => [l.vigencia, l.origem.planejamento?.vigencia]),
    [["2026-12-01", "2026-12-01"], ["2026-12-01", "2026-12-01"]]);
  assert.deepEqual(fecharRevisao(semVigencia, null, [servico]).linhas.map((l) => l.vigencia), ["2026-11-01", null]);
  const semPreco = doServicoPiso([linha("Concreto de teste", "1.0000", null)]);
  assert.equal(fecharRevisao(semPreco, null).linhas[0].vigencia, null);
  assert.deepEqual(fecharRevisao(piso("40.00"), null).linhas.map((l) => l.vigencia), [null, null]);
});
