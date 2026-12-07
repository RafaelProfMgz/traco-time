import assert from "node:assert/strict";
import { test } from "node:test";
import { SEGREDO_REVISAO_LOCAL, segredoDaRevisao } from "./segredo-revisao";

const FORTE = "x".repeat(40);

test("segredo da revisão: obrigatório em hml e produção, valor fixo só local ou sem APP_ENV (teste)", () => {
  assert.equal(segredoDaRevisao({ APP_ENV: "local" }), SEGREDO_REVISAO_LOCAL);
  assert.equal(segredoDaRevisao({}), SEGREDO_REVISAO_LOCAL);
  for (const APP_ENV of ["hml", "production"]) {
    assert.throws(() => segredoDaRevisao({ APP_ENV }), /PLANEJAMENTO_REVISAO_SEGREDO é obrigatório/);
    assert.throws(() => segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: "  " }), /obrigatório/);
    assert.throws(() => segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: SEGREDO_REVISAO_LOCAL }), /não pode ser o valor local/);
    assert.equal(segredoDaRevisao({ APP_ENV, PLANEJAMENTO_REVISAO_SEGREDO: ` ${FORTE} ` }), FORTE);
  }
});

test("segredo da revisão: curto ou com espaço e controle no meio é recusado", () => {
  assert.throws(() => segredoDaRevisao({ APP_ENV: "production", PLANEJAMENTO_REVISAO_SEGREDO: "curto" }), /ao menos 32/);
  assert.throws(() => segredoDaRevisao({ APP_ENV: "local", PLANEJAMENTO_REVISAO_SEGREDO: `${FORTE} ${FORTE}` }), /caracteres inválidos/);
});
