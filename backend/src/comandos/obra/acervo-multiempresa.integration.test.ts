import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "pg";
import { type Transacoes } from "./banco";
import { extrair } from "./extrair";
import { importar } from "./importar";

const host = process.env.TRACO_POSTGRES_HOST;

test("acervo multiempresa: documento independente por obra, medidas tipadas e atualização da fila",
  { skip: !host && "defina TRACO_POSTGRES_HOST para testar com o PostgreSQL" }, async () => {
    const db = new Client({
      host, port: Number(process.env.TRACO_POSTGRES_PORT ?? "5432"),
      database: process.env.TRACO_POSTGRES_DB ?? "traco",
      user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
    });
    const pasta = mkdtempSync(join(tmpdir(), "acervo-multiempresa-"));
    writeFileSync(join(pasta, "quantitativos.csv"), "Descrição;Unidade;Quantidade\nConcreto;m³;2\n");
    await db.connect();
    try {
      await db.query("BEGIN");
      const empresas = await db.query<{ id: string }>(`
        INSERT INTO empresa (nome, plano_id)
        SELECT n.nome, plano.id FROM plano CROSS JOIN (VALUES ('Teste acervo A'), ('Teste acervo B')) n(nome)
        WHERE plano.codigo = 'free' RETURNING id
      `);
      assert.equal(empresas.rowCount, 2);
      const [empresa, outra] = empresas.rows.map(({ id }) => id) as [string, string];
      await db.query("SET LOCAL ROLE traco_app");
      const contexto = (empresaId: string) => db.query("SELECT set_config('app.empresa_id', $1, true)", [empresaId]);
      const transacoes: Transacoes = { async transacao(empresaId, executar) {
        await contexto(empresaId);
        return executar(db);
      } };
      const comuns = { pasta, empresaId: empresa, nomeObra: "Obra teste", dryRun: false };
      for (const chaveObra of ["rodovia-01", "edificio-01"]) {
        const tipologia = chaveObra === "rodovia-01" ? "Rodovia" : "Edifício";
        assert.equal((await importar({ ...comuns, chaveObra, tipologia }, { transacoes })).documentosNovos, 1);
        assert.equal((await importar({ ...comuns, chaveObra }, { transacoes })).documentosNovos, 0);
        const resumo = await extrair({ pasta, empresa: "Teste", nomeObra: comuns.nomeObra, chaveObra, refazer: false }, {
          transacoes, empresas: { buscar: async () => empresa },
          leitores: { processamento: { async documento() { throw new Error("CSV não requer processamento"); } } },
        });
        assert.deepEqual(resumo.erros, []);
        assert.equal(resumo.itens, 1);
      }
      await assert.rejects(importar(comuns, { transacoes }), /mais de uma obra/);
      const documentos = await db.query<{ id: number; obra_id: number; s3_key: string }>(`
        SELECT d.id, d.obra_id, d.s3_key FROM documento d
        JOIN documento_vinculo v ON v.empresa_id = d.empresa_id AND v.documento_id = d.id AND v.obra_id = d.obra_id
        ORDER BY d.id
      `);
      assert.equal(documentos.rows.length, 2);
      const [primeiro, segundo] = documentos.rows as [typeof documentos.rows[number], typeof documentos.rows[number]];
      assert.notEqual(primeiro.obra_id, segundo.obra_id);
      assert.equal(primeiro.s3_key, segundo.s3_key);
      assert.equal((await db.query("SELECT 1 FROM documento_arquivo")).rowCount, 1);

      const { rows: [elemento] } = await db.query<{ id: string }>(`
        INSERT INTO obra_elemento (empresa_id, obra_id, codigo, nome, tipo)
        VALUES ($1, $2, 'T1', 'Trecho 1', 'trecho') RETURNING id
      `, [empresa, primeiro.obra_id]);
      await db.query(`
        INSERT INTO atributo_tecnico (empresa_id, codigo, nome, tipo, unidade_canonica)
        VALUES ($1, 'volume', 'Volume', 'numero', 'm³')
      `, [empresa]);
      const gravarMedida = (unidade: string) => db.query<{ valor_numerico: string }>(`
        INSERT INTO campo_extraido (empresa_id, obra_id, documento_id, elemento_id, campo, atributo_codigo,
          tipo_valor, valor, valor_original, unidade, aba, linha, coluna)
        VALUES ($1, $2, $3, $4, 'volume', 'volume', 'numero', '2.50', '2,50', $5, 'Quantitativos', 2, 'C')
        RETURNING valor_numerico
      `, [empresa, primeiro.obra_id, primeiro.id, elemento?.id, unidade]);
      assert.equal((await gravarMedida("m³")).rows[0]?.valor_numerico, "2.50");
      await db.query("SAVEPOINT unidade_invalida");
      await assert.rejects(gravarMedida("kg"), { code: "23503" });
      await db.query("ROLLBACK TO SAVEPOINT unidade_invalida");

      const { rows: [item] } = await db.query<{ id: string }>(`
        UPDATE item_planilha SET status = 'aprovado' WHERE documento_id = $1 RETURNING id
      `, [primeiro.id]);
      await db.query("RESET ROLE");
      await db.query("DELETE FROM item_busca_pendente WHERE item_id = $1", [item?.id]);
      await db.query("SET LOCAL ROLE traco_app");
      await db.query("UPDATE item_planilha SET quantidade = 3 WHERE id = $1", [item?.id]);
      await contexto(outra);
      assert.equal((await db.query("SELECT 1 FROM documento_arquivo")).rowCount, 0);
      assert.equal((await db.query("SELECT 1 FROM obra_elemento")).rowCount, 0);
      assert.equal((await db.query("SELECT 1 FROM atributo_tecnico")).rowCount, 0);
      await db.query("RESET ROLE");
      assert.equal((await db.query("SELECT 1 FROM item_busca_pendente WHERE item_id = $1", [item?.id])).rowCount, 1);
    } finally {
      await db.query("ROLLBACK").finally(() => db.end());
      rmSync(pasta, { recursive: true, force: true });
    }
  });
