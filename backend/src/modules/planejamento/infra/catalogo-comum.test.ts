import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcervoPublico } from "../../acervo/acervo.module";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { ATOR, EMPRESA_A } from "../application/dobles";
import { BuscaIndisponivel, ComumSemPermissao, MENSAGEM_FONTE } from "../domain/planejamento";
import { CatalogoDoAcervo } from "./catalogo-comum";

const acesso = { empresa: EMPRESA_A, permissoes: ["obra:ver"] };
const MODELO = {
  id: 7, codigo: "galpao", versao: 1, titulo: "Galpão-modelo", tipologia: "Galpão", uf: "MT", porte_min_m2: "0", porte_max_m2: null,
  area_m2: "1000.0000", data_base: "2026-01", origem: "curadoria", estado: "publicada",
};

const catalogo = (resposta: () => Promise<unknown>) => new CatalogoDoAcervo({ listarModelos: resposta } as unknown as AcervoPublico);

test("catálogo comum: modelo_versao_id sai como inteiro", async () => {
  const modelos = await catalogo(async () => [MODELO]).modelos(ATOR, acesso, "Galpão", 5);
  assert.deepEqual(modelos, [{ modelo_versao_id: 7, titulo: "Galpão-modelo", tipologia: "Galpão", uf: "MT", area_m2: "1000.0000", estado: "publicada" }]);
});

test("catálogo comum: 503 vira fonte indisponível, 403 vira ComumSemPermissao com o erro original; o resto passa", async () => {
  await assert.rejects(catalogo(async () => { throw new ErroAcesso(503, "Banco fora do ar"); }).modelos(ATOR, acesso, "Galpão", 5),
    (erro) => erro instanceof BuscaIndisponivel && !(erro instanceof ComumSemPermissao) && erro.message === MENSAGEM_FONTE.comum);
  const proibido = new ErroAcesso(403, "Sem permissão");
  await assert.rejects(catalogo(async () => { throw proibido; }).modelos(ATOR, acesso, "Galpão", 5),
    (erro) => erro instanceof ComumSemPermissao && erro.causa === proibido);
  const outro = new ErroAcesso(404, "?");
  await assert.rejects(catalogo(async () => { throw outro; }).modelos(ATOR, acesso, "Galpão", 5), (erro) => erro === outro);
});
