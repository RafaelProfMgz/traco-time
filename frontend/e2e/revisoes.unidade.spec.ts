import { expect, test } from "@playwright/test";
import { textoDaCobertura } from "../lib/cobertura";
import { coberturaDaRevisao, lerBdi, nomeDaPlanilha, pedidoDeRevisao } from "../lib/revisoes";

const rotulo = (r: Parameters<typeof coberturaDaRevisao>[0]) => textoDaCobertura(coberturaDaRevisao(r)).completo.replace(/\u00a0/g, " ");

test("cobertura gravada usa os mesmos rótulos do rascunho", () => {
  expect(rotulo({ cobertura: { estado: "sem_preco", itens_precificados: 0, itens_pendentes: 3 }, custo_direto: null, custo_direto_conhecido: null }))
    .toBe("Sem preço informado · 3 itens pendentes");
  expect(rotulo({ cobertura: { estado: "parcial", itens_precificados: 2, itens_pendentes: 1 }, custo_direto: null, custo_direto_conhecido: "1500.00" }))
    .toBe("Subtotal conhecido: R$ 1.500,00 · 1 item pendente");
  expect(rotulo({ cobertura: { estado: "completo", itens_precificados: 2, itens_pendentes: 0 }, custo_direto: "2000.00", custo_direto_conhecido: "2000.00" }))
    .toBe("Custo total: R$ 2.000,00 · 2 de 2 itens precificados");
});

test("revisão parcial não mostra custo direto como total", () => {
  expect(coberturaDaRevisao({ cobertura: { estado: "parcial", itens_precificados: 1, itens_pendentes: 1 }, custo_direto: "999.00", custo_direto_conhecido: "100.00" }).valor)
    .toBe("100.00");
});

test("BDI em porcentagem pt-BR; vazio é sem BDI", () => {
  expect(lerBdi("")).toEqual({ bdi: null });
  expect(lerBdi("22,5")).toEqual({ bdi: "22.5" });
  expect(lerBdi("25%")).toEqual({ bdi: "25" });
  expect(lerBdi("0")).toEqual({ bdi: "0" });
  expect(lerBdi("101")).toHaveProperty("erro");
  expect(lerBdi("-1")).toHaveProperty("erro");
});

test("corpo da emissão não manda texto vazio nem BDI ausente", () => {
  expect(pedidoDeRevisao({ chave: "k", estado: "preliminar", escopo: "  ", exclusoes: "", premissas: " Piso ", bdi: null })).toEqual({
    chave_idempotencia: "k",
    estado: "preliminar",
    premissas: "Piso",
  });
  expect(pedidoDeRevisao({ chave: "k", estado: "aprovada", escopo: "Galpão", exclusoes: "", premissas: "", bdi: "20" })).toEqual({
    chave_idempotencia: "k",
    estado: "aprovada",
    escopo: "Galpão",
    bdi_pct: "20",
  });
  const versao = "a".repeat(64);
  expect(pedidoDeRevisao({ chave: "k", estado: "preliminar", escopo: "", exclusoes: "", premissas: "", bdi: null, rascunhoVersao: versao })).toEqual({
    chave_idempotencia: "k",
    estado: "preliminar",
    rascunho_versao: versao,
  });
});

test("nome da planilha da revisão", () => {
  expect(nomeDaPlanilha("ORC-2026/001", 3, "xlsx")).toBe("ORC-2026-001-revisao-3.xlsx");
});
