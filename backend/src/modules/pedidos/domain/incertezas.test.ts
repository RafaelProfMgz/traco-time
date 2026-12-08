import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIANCA_MINIMA, trechosIncertos } from "./incertezas";

test("números falados que se confundem pedem confirmação, por extenso ou em dígitos", () => {
  const trechos = trechosIncertos([
    { texto: "Laje", inicio_s: 0, fim_s: 0.4, confianca: 0.99 },
    { texto: "de", inicio_s: 0.4, fim_s: 0.5, confianca: 0.99 },
    { texto: "quinze", inicio_s: 0.5, fim_s: 1, confianca: 0.98 },
    { texto: "Cinquenta,", inicio_s: 1.2, fim_s: 1.8 },
    { texto: "50", inicio_s: 2, fim_s: 2.3, confianca: 0.95 },
    { texto: "dezesseis", inicio_s: 3, fim_s: 3.5 },
    { texto: "150", inicio_s: 4, fim_s: 4.5, confianca: 0.95 },
    { texto: "vinte", inicio_s: 5, fim_s: 5.3, confianca: 0.95 },
  ]);
  assert.deepEqual(trechos, [
    { texto: "quinze", inicio_s: 0.5, fim_s: 1, motivo: "numero_ambiguo" },
    { texto: "Cinquenta,", inicio_s: 1.2, fim_s: 1.8, motivo: "numero_ambiguo" },
    { texto: "50", inicio_s: 2, fim_s: 2.3, motivo: "numero_ambiguo" },
    { texto: "dezesseis", inicio_s: 3, fim_s: 3.5, motivo: "numero_ambiguo" },
  ]);
});

test("baixa confiança só quando o provedor informa a confiança", () => {
  const trechos = trechosIncertos([
    { texto: "graneleiro", inicio_s: 1, fim_s: 1.6, confianca: CONFIANCA_MINIMA - 0.01 },
    { texto: "armazém", inicio_s: 0, fim_s: 0.9, confianca: CONFIANCA_MINIMA },
    { texto: "metálico", inicio_s: 2, fim_s: 2.5 },
  ]);
  assert.deepEqual(trechos, [{ texto: "graneleiro", inicio_s: 1, fim_s: 1.6, motivo: "baixa_confianca" }]);
});

test("palavra sem tempo no áudio não vira trecho: não se inventa o intervalo", () => {
  assert.deepEqual(trechosIncertos([
    { texto: "quinze" }, { texto: "quinze", inicio_s: 1 }, { texto: "quinze", inicio_s: Number.NaN, fim_s: 2 }, { texto: " ", inicio_s: 0, fim_s: 1 },
  ]), []);
});
