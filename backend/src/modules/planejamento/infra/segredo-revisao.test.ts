import assert from "node:assert/strict";
import { test } from "node:test";
import { SEGREDO_REVISAO_LOCAL, segredoDaRevisao } from "./segredo-revisao";

const FORTE = "x".repeat(40);

test("segredo da revisão: obrigatório em hml e produção, valor fixo só local ou sem APP_ENV em teste", () => {
  assert.equal(segredoDaRevisao({ APP_ENV: "local" }), SEGREDO_REVISAO_LOCAL);
  assert.equal(segredoDaRevisao({ NODE_ENV: "test" }), SEGREDO_REVISAO_LOCAL);
  assert.equal(segredoDaRevisao({ NODE_TEST_CONTEXT: "child-v8" }), SEGREDO_REVISAO_LOCAL);
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined, "o node --test marca o processo do arquivo de teste");
  assert.equal(segredoDaRevisao({ NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT }), SEGREDO_REVISAO_LOCAL);
  for (const APP_ENV of ["hml", "production"]) {
    assert.throws(() => segredoDaRevisao({ APP_ENV }), /PLANEJAMENTO_REVISAO_SEGREDO é obrigatório/);
    assert.throws(() => segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: "  " }), /obrigatório/);
    assert.throws(() => segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: SEGREDO_REVISAO_LOCAL }), /não pode ser o valor local/);
    assert.equal(segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: ` ${FORTE} ` }), FORTE);
  }
});

test("segredo da revisão: APP_ENV ausente fora de teste é erro, não local", () => {
  assert.throws(() => segredoDaRevisao({}), /APP_ENV é obrigatório/);
  assert.throws(() => segredoDaRevisao({ NODE_ENV: "production", PLANEJAMENTO_REVISAO_SEGREDO: FORTE }), /APP_ENV é obrigatório/);
});

test("segredo da revisão: curto ou com espaço e controle no meio é recusado", () => {
  assert.throws(() => segredoDaRevisao({ APP_ENV: "production", PLANEJAMENTO_REVISAO_SEGREDO: "curto" }), /ao menos 32/);
  assert.throws(() => segredoDaRevisao({ APP_ENV: "local", PLANEJAMENTO_REVISAO_SEGREDO: `${FORTE} ${FORTE}` }), /caracteres inválidos/);
});
