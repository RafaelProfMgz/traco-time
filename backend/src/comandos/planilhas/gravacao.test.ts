import assert from "node:assert/strict";
import { test } from "node:test";
import { ErroDoBanco } from "../erro-banco";
import { Extraido } from "./extracao";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { documento, gravar, Obras, novoResumo, type Cliente } from "./gravacao";

const EMPRESA = "22222222-2222-4222-8222-222222222222";
const SECRETO = "valor-da-celula-fictício";

test("falha do pg no lote sai com código, tabela e origem do lote, sem o valor da célula", async () => {
  const db: Cliente = {
    async query() {
      throw Object.assign(new Error(`invalid input syntax for type numeric: "${SECRETO}"`), { code: "22P02", severity: "ERROR" });
    },
  };
  const ext = new Extraido();
  ext.registros.set("planilha_linha", [
    { aba: "Custos", linha: 4, campos: { valores: "[]" } },
    { aba: "Custos", linha: 7, campos: { valores: "[]" } },
  ]);
  const resumo = novoResumo();
  await assert.rejects(
    gravar(db, EMPRESA, { id: 1, obraId: 1 }, ext, new Obras(db, EMPRESA, resumo), resumo),
    (erro: unknown) => {
      assert.ok(erro instanceof ErroDoBanco);
      assert.equal(erro.message, "erro do banco (código 22P02, tabela planilha_linha, origem lote da aba Custos, linhas 4-7)");
      assert.ok(!erro.message.includes(SECRETO));
      return true;
    },
  );
});

test("documento: planilha de obra já catalogada nela reaproveita o documento, sem criar o de gestão", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "gestao-"));
  try {
    const caminho = join(pasta, "cop.xlsm");
    writeFileSync(caminho, "conteúdo fictício");
    const consultas: string[] = [];
    const db: Cliente = {
      async query(sql: string) {
        consultas.push(sql);
        return { rows: sql.includes("obra_id = $2") ? [{ id: 42 }] : [] } as never;
      },
    };
    const resumo = novoResumo();
    assert.deepEqual(await documento(db, EMPRESA, caminho, resumo, 7), { id: 42, obraId: 7 });
    assert.ok(!consultas.some((sql) => sql.includes("INSERT")));
    assert.equal(resumo.documentosNovos, 0);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("documento: sem obra, ou sem o arquivo nela, segue catalogando o documento de gestão", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "gestao-"));
  try {
    const caminho = join(pasta, "controle.xlsx");
    writeFileSync(caminho, "conteúdo fictício");
    const db: Cliente = {
      async query(sql: string) {
        return { rows: sql.includes("INSERT") ? [{ id: 5 }] : [] } as never;
      },
    };
    const resumo = novoResumo();
    assert.deepEqual(await documento(db, EMPRESA, caminho, resumo, 7), { id: 5, obraId: null });
    assert.deepEqual(await documento(db, EMPRESA, caminho, resumo), { id: 5, obraId: null });
    assert.equal(resumo.documentosNovos, 2);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("documento: arquivo já catalogado em outra obra da empresa é reaproveitado, sem documento de gestão em dobro", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "gestao-"));
  try {
    const caminho = join(pasta, "orcamento.xlsx");
    writeFileSync(caminho, "conteúdo fictício");
    const consultas: string[] = [];
    const db: Cliente = {
      async query(sql: string) {
        consultas.push(sql);
        return { rows: sql.includes("ORDER BY obra_id IS NOT NULL") ? [{ id: 9, obra_id: 3 }] : [] } as never;
      },
    };
    const resumo = novoResumo();
    assert.deepEqual(await documento(db, EMPRESA, caminho, resumo), { id: 9, obraId: 3 });
    assert.ok(!consultas.some((sql) => sql.includes("INSERT")));
    assert.equal(resumo.documentosNovos, 0);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
