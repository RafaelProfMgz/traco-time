import { expect, test } from "@playwright/test";
import { coberturaDasLinhas, coberturaDosContadores, decimalDoMontador, textoDaCobertura, type LinhaDeCusto } from "../lib/cobertura";

const rotulo = (linhas: LinhaDeCusto[], gravado?: string | null) =>
  textoDaCobertura(coberturaDasLinhas(linhas, gravado)).completo.replace(/\u00a0/g, " ");

const semCusto: LinhaDeCusto = { quantidade: "3", custoUnitario: null };
const cem: LinhaDeCusto = { quantidade: "2", custoUnitario: "50.00" };
const zero: LinhaDeCusto = { quantidade: "4", custoUnitario: "0" };

test("0 de 2 com custo: sem preço, valor ausente", () => {
  const c = coberturaDasLinhas([semCusto, semCusto]);
  expect(c).toEqual({ estado: "sem_preco", precificados: 0, pendentes: 2, valor: null });
  expect(rotulo([semCusto, semCusto])).toBe("Sem preço informado · 2 itens pendentes");
});

test("1 de 2 com R$ 100,00: subtotal conhecido", () => {
  expect(coberturaDasLinhas([cem, semCusto])).toEqual({ estado: "parcial", precificados: 1, pendentes: 1, valor: "100.00" });
  expect(rotulo([cem, semCusto])).toBe("Subtotal conhecido: R$ 100,00 · 1 item pendente");
});

test("1 de 2 com zero confirmado: subtotal conhecido de R$ 0,00", () => {
  expect(coberturaDasLinhas([zero, semCusto]).valor).toBe("0.00");
  expect(rotulo([zero, semCusto])).toBe("Subtotal conhecido: R$ 0,00 · 1 item pendente");
});

test("2 de 2 com R$ 100,00 e zero confirmado: custo total", () => {
  expect(coberturaDasLinhas([cem, zero]).estado).toBe("completo");
  expect(rotulo([cem, zero])).toBe("Custo total: R$ 100,00 · 2 de 2 itens precificados");
});

test("2 de 2 com zero confirmado: custo total de R$ 0,00", () => {
  expect(rotulo([zero, zero])).toBe("Custo total: R$ 0,00 · 2 de 2 itens precificados");
});

test("linha excluída fica fora do subtotal e das pendências", () => {
  const excluida: LinhaDeCusto = { quantidade: "10", custoUnitario: "99", incluido: false };
  const excluidaSemCusto: LinhaDeCusto = { ...semCusto, incluido: false };
  expect(coberturaDasLinhas([cem, excluida, excluidaSemCusto])).toEqual({ estado: "completo", precificados: 1, pendentes: 0, valor: "100.00" });
});

test("fracionário segue a soma decimal e o arredondamento do backend", () => {
  expect(coberturaDasLinhas([{ quantidade: "1", custoUnitario: "0.125" }]).valor).toBe("0.12");
  expect(coberturaDasLinhas([{ quantidade: "1", custoUnitario: "0.135" }]).valor).toBe("0.14");
  expect(coberturaDasLinhas([{ quantidade: "1", custoUnitario: "0.1" }, { quantidade: "1", custoUnitario: "0.2" }]).valor).toBe("0.30");
  expect(coberturaDasLinhas([{ quantidade: decimalDoMontador(2.5), custoUnitario: decimalDoMontador(33.3333) }]).valor).toBe("83.33");
  expect(coberturaDasLinhas([{ quantidade: decimalDoMontador(12.5), custoUnitario: null }]).valor).toBeNull();
});

test("orçamento legado mantém o valor gravado e deriva a cobertura das linhas", () => {
  expect(coberturaDasLinhas([cem, semCusto], "120.00")).toEqual({ estado: "parcial", precificados: 1, pendentes: 1, valor: "120.00" });
  expect(coberturaDasLinhas([semCusto], "0.00").valor).toBeNull();
});

test("contadores da lista dão a mesma cobertura", () => {
  expect(coberturaDosContadores(2, 2, null)).toEqual({ estado: "sem_preco", precificados: 0, pendentes: 2, valor: null });
  expect(coberturaDosContadores(2, 1, "100.00")).toEqual({ estado: "parcial", precificados: 1, pendentes: 1, valor: "100.00" });
  expect(coberturaDosContadores(2, 0, "100.00").estado).toBe("completo");
});

test("quantidade ou custo em formato inválido conta como pendente", () => {
  expect(coberturaDasLinhas([cem, { quantidade: "abc", custoUnitario: "10" }, { quantidade: "1", custoUnitario: "1,5" }])).toEqual({ estado: "parcial", precificados: 1, pendentes: 2, valor: "100.00" });
  expect(coberturaDasLinhas([{ quantidade: "", custoUnitario: "10" }]).estado).toBe("sem_preco");
});

test("singular e orçamento sem itens", () => {
  expect(rotulo([cem])).toBe("Custo total: R$ 100,00 · 1 de 1 item precificado");
  expect(rotulo([semCusto])).toBe("Sem preço informado · 1 item pendente");
  expect(rotulo([])).toBe("Sem preço informado · nenhum item");
});
