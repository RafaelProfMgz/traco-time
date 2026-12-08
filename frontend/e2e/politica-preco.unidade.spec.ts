import { expect, test } from "@playwright/test";
import { fontesNaTela, moverFonte, pedidoDaPolitica, resumoDaPolitica } from "../lib/politica-preco";

const FORNECEDOR = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

test("habilitadas vêm na ordem da política e as demais depois, desligadas", () => {
  expect(fontesNaTela({ fontes: ["sinapi", "tabela_propria"] })).toEqual([
    { fonte: "sinapi", habilitada: true },
    { fonte: "tabela_propria", habilitada: true },
    { fonte: "fornecedor", habilitada: false },
    { fonte: "cotacao_externa", habilitada: false },
  ]);
});

test("mover troca com a vizinha e não passa dos limites", () => {
  const lista = fontesNaTela({ fontes: ["tabela_propria", "fornecedor"] });
  expect(moverFonte(lista, 1, -1).map((f) => f.fonte).slice(0, 2)).toEqual(["fornecedor", "tabela_propria"]);
  expect(moverFonte(lista, 0, -1)).toBe(lista);
  expect(moverFonte(lista, 3, 1)).toBe(lista);
});

test("o pedido leva só as habilitadas, na ordem; sem fonte ou preferido sem a fonte fornecedor não salva", () => {
  const lista = fontesNaTela({ fontes: ["fornecedor", "tabela_propria"] });
  expect(pedidoDaPolitica(lista, FORNECEDOR)).toEqual({ fontes: ["fornecedor", "tabela_propria"], fornecedor_preferido_id: FORNECEDOR });
  expect(pedidoDaPolitica(lista, "")).toEqual({ fontes: ["fornecedor", "tabela_propria"], fornecedor_preferido_id: null });
  expect("erro" in pedidoDaPolitica(lista.map((f) => ({ ...f, habilitada: false })), "")).toBe(true);
  expect("erro" in pedidoDaPolitica(fontesNaTela({ fontes: ["sinapi"] }), FORNECEDOR)).toBe(true);
});

test("resumo mostra a ordem, o preferido e quando vale o padrão", () => {
  expect(resumoDaPolitica({ fontes: ["tabela_propria", "fornecedor"], fornecedor_preferido: null, padrao: true, atualizada_em: null }))
    .toBe("Tabela própria → Fornecedor · ordem padrão");
  expect(resumoDaPolitica({
    fontes: ["fornecedor", "sinapi"], fornecedor_preferido: { id: FORNECEDOR, razao_social: "Fornecedor X", ativo: true }, padrao: false,
    atualizada_em: "2026-12-08T12:00:00Z",
  })).toBe("Fornecedor → SINAPI (preferido: Fornecedor X)");
  expect(resumoDaPolitica({
    fontes: ["fornecedor"], fornecedor_preferido: { id: FORNECEDOR, razao_social: null, ativo: true }, padrao: false, atualizada_em: null,
  })).toBe("Fornecedor (fornecedor preferido definido)");
});
