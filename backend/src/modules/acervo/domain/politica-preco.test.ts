import assert from "node:assert/strict";
import { test } from "node:test";
import { politicaPadrao, politicaParaLeitor, validarPolitica, type PoliticaDaEmpresa } from "./politica-preco";

const FORNECEDOR = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

test("sem política salva vale a ordem atual do resolvedor: tabela própria e depois fornecedor", () => {
  assert.deepEqual(politicaPadrao(), { fontes: ["tabela_propria", "fornecedor"], fornecedor_preferido: null, padrao: true, atualizada_em: null });
});

test("política válida mantém a ordem; fonte desconhecida, repetida, lista vazia e preferido sem a fonte fornecedor são recusados", () => {
  assert.deepEqual(validarPolitica({ fontes: ["sinapi", "cotacao_externa", "fornecedor"], fornecedor_preferido_id: FORNECEDOR }),
    { fontes: ["sinapi", "cotacao_externa", "fornecedor"] });
  for (const nova of [
    { fontes: ["planilha"], fornecedor_preferido_id: null },
    { fontes: ["sinapi", "sinapi"], fornecedor_preferido_id: null },
    { fontes: [], fornecedor_preferido_id: null },
    { fontes: ["tabela_propria"], fornecedor_preferido_id: FORNECEDOR },
  ]) {
    assert.ok("invalido" in validarPolitica(nova), JSON.stringify(nova));
  }
});

test("sem fornecedor:ver a razão social do preferido vira null; id, ativo e o resto da política ficam", () => {
  const politica: PoliticaDaEmpresa = {
    fontes: ["fornecedor"], fornecedor_preferido: { id: FORNECEDOR, razao_social: "Aço Ltda", ativo: false },
    padrao: false, atualizada_em: "2026-12-01T12:00:00Z",
  };
  assert.deepEqual(politicaParaLeitor(politica, true), politica);
  assert.deepEqual(politicaParaLeitor(politica, false), { ...politica, fornecedor_preferido: { id: FORNECEDOR, razao_social: null, ativo: false } });
  assert.deepEqual(politicaParaLeitor(politicaPadrao(), false), politicaPadrao());
});
