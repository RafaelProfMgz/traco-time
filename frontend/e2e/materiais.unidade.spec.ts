import { expect, test } from "@playwright/test";
import { agregarMateriais, idDaReferencia, indicadorDaObra } from "../lib/materiais";
import type { IndicadorHistorico, Obra } from "../lib/tipos";

const obra: Obra = {
  id: "1", nome: "Obra fictícia", tipologia: "Barracão industrial", cidade: null, uf: null, ano: 2024, comprimento: null,
  largura: null, altura: null, area: 1000, capacidade: null, fundacao: null, arquivo: null,
  itens: [{ id: "i1", descricao: "Piso industrial", unidade: "m3", quantidade: 120, custoUnitario: null, origem: { obra: "Obra fictícia", arquivo: "a.xlsx", aba: "A", linha: 2 } }],
};

const indicador: IndicadorHistorico = {
  chave: "piso-industrial|m³", descricao: "Piso industrial de concreto", unidade: "m³", situacao: "calculado", denominador: "area_piso",
  unidade_indicador: "m³/m²", amostra: 1, indicador: "0.12", media: "0.12", dispersao: null,
  obras_usadas: [{ origem: "privada", obra_id: 1, modelo_versao_id: null, nome: "Obra fictícia", quantidade: "120", denominador: "1000", indicador: "0.12" }],
  obras_sem_denominador: [{ origem: "comum", obra_id: null, modelo_versao_id: 7, nome: "Modelo", quantidade: "90", motivo: "obra sem área de piso revisada" }],
  motivo: null,
};

test("o quadro agrupa pela chave que a API usa e não calcula indicador no cliente", () => {
  const [m] = agregarMateriais([obra]);
  expect(m.chave).toBe(indicador.chave);
  expect(m).not.toHaveProperty("taxaM2");
  expect(m.usos[0]).not.toHaveProperty("taxaM2");
});

test("indicador da obra vem da resposta da API, com o motivo quando a obra não entra", () => {
  expect(idDaReferencia(indicador.obras_sem_denominador[0])).toBe("comum:7");
  expect(indicadorDaObra(indicador, "1")).toEqual({ valor: 0.12, motivo: null });
  expect(indicadorDaObra(indicador, "comum:7")).toEqual({ valor: null, motivo: "obra sem área de piso revisada" });
  expect(indicadorDaObra(indicador, "9")).toBeNull();
});
