import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Cliente, Transacoes } from "./banco";
import { chaveDoOriginal, enviarOriginais, type Objetos } from "./enviar";

const EMPRESA = "00000000-0000-4000-8000-000000000001";
const pasta = mkdtempSync(join(tmpdir(), "enviar-"));
after(() => rmSync(pasta, { recursive: true, force: true }));
writeFileSync(join(pasta, "a.pdf"), "conteúdo fictício A");
writeFileSync(join(pasta, "b.dwg"), "conteúdo fictício B");
writeFileSync(join(pasta, "mudou.pdf"), "outro conteúdo");
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

function banco() {
  const consultas: { sql: string; valores: unknown[] }[] = [];
  const cliente: Cliente = {
    async query(sql, valores = []) {
      consultas.push({ sql, valores });
      if (sql.startsWith("SELECT id, caminho_relativo")) {
        return {
          rows: [
            { id: 1, caminho_relativo: "a.pdf", sha256: sha("conteúdo fictício A"), extensao: "pdf", s3_key: "local/x/a.pdf" },
            { id: 2, caminho_relativo: "b.dwg", sha256: sha("conteúdo fictício B"), extensao: "DWG", s3_key: "local/x/b.dwg" },
            { id: 3, caminho_relativo: "mudou.pdf", sha256: sha("original"), extensao: "pdf", s3_key: "local/x/mudou.pdf" },
            { id: 4, caminho_relativo: "../fora.pdf", sha256: sha("x"), extensao: "pdf", s3_key: "local/x/fora.pdf" },
          ],
          rowCount: 4,
        };
      }
      return { rows: [], rowCount: 1 };
    },
  } as Cliente;
  const transacoes: Transacoes = { transacao: async (_e, f) => f(cliente) } as Transacoes;
  return { transacoes, consultas };
}

test("envia por conteúdo, confere o SHA-256, não sai da pasta e não reenvia o que já existe", async () => {
  const { transacoes, consultas } = banco();
  const enviados: string[] = [];
  const objetos: Objetos = {
    tamanho: async (chave) => (chave.endsWith(".dwg") ? Buffer.byteLength("conteúdo fictício B") : null),
    enviar: async (chave, _corpo, checksum) => {
      enviados.push(chave);
      assert.equal(checksum, Buffer.from(sha("conteúdo fictício A"), "hex").toString("base64"));
    },
  };
  const r = await enviarOriginais({ pasta, empresaId: EMPRESA, obraId: 7 }, { transacoes, objetos });
  assert.deepEqual(enviados, [chaveDoOriginal(EMPRESA, sha("conteúdo fictício A"), "pdf")]);
  assert.equal(r.enviados, 1);
  assert.equal(r.jaNoArmazenamento, 1);
  assert.deepEqual(r.erros.map((e) => e.split(":")[0]), ["mudou.pdf", "../fora.pdf"]);
  const updates = consultas.filter((c) => c.sql.trimStart().startsWith("UPDATE documento"));
  assert.deepEqual(updates.map((u) => u.valores[1]), [
    `empresas/${EMPRESA}/importacoes-obra/${sha("conteúdo fictício A")}.pdf`,
    `empresas/${EMPRESA}/importacoes-obra/${sha("conteúdo fictício B")}.dwg`,
  ]);
  assert.match(updates[0]?.sql ?? "", /WHEN status = 'na_fila' AND \(metadados -> 'leitura'\) IS NOT NULL/);
});
