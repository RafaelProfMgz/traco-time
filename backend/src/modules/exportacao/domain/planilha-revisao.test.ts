import assert from "node:assert/strict";
import { test } from "node:test";
import type { RevisaoOrcamento } from "../../acervo/acervo.module";
import { csvDe } from "./exportacao";
import { CABECALHO_LINHAS, planilhaDaRevisao } from "./planilha-revisao";

const origem = { item_id: "i", estatistica: "manual", estatistica_custo: "manual", n_obras: null, ajustado: false, justificativa_ajuste: null, itens_planilha: [] };

const revisao = (campos: Partial<RevisaoOrcamento> = {}): RevisaoOrcamento => ({
  id: "r", numero: 2, orcamento_id: "o", orcamento_codigo: "ORC-2026-0001", titulo: "=Piso de teste", estado: "preliminar",
  criada_em: "2026-12-08T12:00:00Z", responsavel: { id: "u", nome: "Fulana" }, data_base: "2026-01-31", escopo: "Piso", exclusoes: null,
  premissas: null, rascunho_versao: "0".repeat(64),
  linhas: [
    { ordem: 1, descricao: "Concreto de teste", unidade: "m³", quantidade: "100.0000", preco_unitario: "300.0000", custo: "30000.00",
      fonte: "historico", vigencia: null, origem: { ...origem, estatistica: "mediana", n_obras: 3 } },
    { ordem: 2, descricao: "Mão de obra de teste", unidade: "h", quantidade: "50.0000", preco_unitario: null, custo: null, fonte: null,
      vigencia: null, origem: { ...origem, ajustado: true, justificativa_ajuste: "medido" } },
  ],
  servicos: [], cobertura: { estado: "parcial", itens_precificados: 1, itens_pendentes: 1 }, custo_direto: null,
  custo_direto_conhecido: "30000.00", bdi_pct: "10.00", preco_final: null,
  pendencias: [{ tipo: "preco_ausente", mensagem: "Sem preço unitário: Mão de obra de teste", linha: 2 }], pode_ver_precos: true,
  ...campos,
});

const completa = () => revisao({
  cobertura: { estado: "completo", itens_precificados: 2, itens_pendentes: 0 }, custo_direto: "32000.00", preco_final: "35200.00",
  pendencias: [],
});

const valor = (linhas: readonly (readonly string[])[], rotulo: string) => linhas.find((l) => l[0] === rotulo);

test("planilha da revisão: cobertura parcial, subtotal conhecido, total em aberto com o motivo e pendência visível", () => {
  const linhas = planilhaDaRevisao(revisao());
  assert.deepEqual(valor(linhas, "Cobertura"), ["Cobertura", "Parcial: 1 de 2 itens precificados, 1 pendente"]);
  assert.deepEqual(valor(linhas, "Custo direto"), ["Custo direto", "", "em aberto: cobertura incompleta"]);
  assert.deepEqual(valor(linhas, "Custo direto conhecido"), ["Custo direto conhecido", "30000.00"]);
  assert.deepEqual(valor(linhas, "Preço final"), ["Preço final", "", "em aberto: cobertura incompleta"]);
  const inicio = linhas.findIndex((l) => l[0] === CABECALHO_LINHAS[0]);
  assert.deepEqual(linhas.slice(inicio + 1, inicio + 3), [
    ["1", "Concreto de teste", "m³", "100.0000", "300.0000", "30000.00", "historico", "", "mediana de 3 obras", "precificado"],
    ["2", "Mão de obra de teste", "h", "50.0000", "", "", "", "", "manual · ajustado: medido", "pendente: sem preço"],
  ]);
  assert.deepEqual(linhas.at(-1), ["preco_ausente", "Sem preço unitário: Mão de obra de teste", "linha 2"]);
});

test("sem preco:ver: valores em branco com o motivo, quantidades mantidas e a linha precificada marcada como oculta", () => {
  const linhas = planilhaDaRevisao(revisao({
    pode_ver_precos: false, custo_direto_conhecido: null,
    linhas: revisao().linhas.map((l) => ({ ...l, preco_unitario: null, custo: null })),
  }));
  assert.deepEqual(valor(linhas, "Custo direto conhecido"), ["Custo direto conhecido", "", "oculto: sem permissão para ver preços"]);
  const concreto = linhas.find((l) => l[1] === "Concreto de teste")!;
  assert.deepEqual([concreto[3], concreto[4], concreto[5], concreto[9]], ["100.0000", "", "", "precificado (valor oculto)"]);
});

test("CSV escapa texto que parece fórmula e mostra totais e pendências", () => {
  const csv = csvDe(planilhaDaRevisao(completa())).toString("utf8");
  assert.ok(csv.startsWith("\uFEFFOrçamento;ORC-2026-0001;'=Piso de teste\r\n"));
  assert.ok(csv.includes("\r\nPreço final;35200.00\r\n"));
  assert.ok(csv.includes("\r\nPendências\r\nNenhuma\r\n"));
});
