import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { CABECALHO, linhaDe } from "../domain/exportacao";
import { planilhaDaRevisao } from "../domain/planilha-revisao";
import type { RevisaoOrcamento } from "../../acervo/acervo.module";
import { gerarXlsx, gerarXlsxDaRevisao } from "./xlsx";

test("XLSX abre, tem a aba de importação, o cabeçalho do layout e as células em texto", async () => {
  const linha = linhaDe({
    id: "1", valor: "0.5000", unidade: "kg", obra: "Obra", arquivo: "=SOMA(A1)", revisao: null, aba: "Aba", linha: 3, status: "aprovado",
  }, "ok");
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(await gerarXlsx([linha]) as unknown as ArrayBuffer);
  const aba = livro.getWorksheet("Importação")!;
  assert.deepEqual((aba.getRow(1).values as string[]).slice(1), [...CABECALHO]);
  assert.deepEqual((aba.getRow(2).values as unknown[]).slice(1), [
    "0.5000", "kg", "Obra", "=SOMA(A1)", "", "Aba, linha 3", "Aprovado", "ok",
  ]);
  assert.equal(aba.getCell("A2").type, ExcelJS.ValueType.String);
  assert.equal(aba.getCell("D2").type, ExcelJS.ValueType.String);
});

test("XLSX da revisão abre na aba Revisão com tudo em texto, inclusive o título que parece fórmula", async () => {
  const linhas = planilhaDaRevisao({
    id: "r", numero: 1, orcamento_id: "o", orcamento_codigo: "ORC-2026-0001", titulo: "=Piso de teste", estado: "aprovada",
    criada_em: "2026-12-08T12:00:00Z", responsavel: { id: "u", nome: null }, data_base: null, escopo: null, exclusoes: null,
    premissas: null, rascunho_versao: "0".repeat(64), linhas: [], servicos: [],
    cobertura: { estado: "completo", itens_precificados: 1, itens_pendentes: 0 }, custo_direto: "32000.00",
    custo_direto_conhecido: "32000.00", bdi_pct: "10.00", preco_final: "35200.00", pendencias: [], pode_ver_precos: true,
  } satisfies RevisaoOrcamento);
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(await gerarXlsxDaRevisao(linhas) as unknown as ArrayBuffer);
  const aba = livro.getWorksheet("Revisão")!;
  assert.deepEqual((aba.getRow(1).values as unknown[]).slice(1), ["Orçamento", "ORC-2026-0001", "=Piso de teste"]);
  assert.equal(aba.getCell("C1").type, ExcelJS.ValueType.String);
  const preco = linhas.findIndex((l) => l[0] === "Preço final") + 1;
  assert.equal(aba.getCell(`B${preco}`).value, "35200.00");
  assert.equal(aba.getCell(`B${preco}`).type, ExcelJS.ValueType.String);
});
