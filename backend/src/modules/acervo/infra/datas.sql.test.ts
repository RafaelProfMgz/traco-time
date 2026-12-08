import assert from "node:assert/strict";
import { test } from "node:test";
import { Pool, type PoolClient } from "pg";
import { anoCivil, dataCivil, FUSO_CIVIL } from "./datas.sql";
import { OrcamentosPostgres } from "./orcamentos-postgres";

test("expressões de data civil convertem para o fuso do legado antes de truncar", () => {
  assert.equal(FUSO_CIVIL, "UTC");
  assert.equal(dataCivil("o.criado_em"), "(o.criado_em AT TIME ZONE 'UTC')::date::text");
  assert.equal(anoCivil("o.criado_em"), "extract(year FROM o.criado_em AT TIME ZONE 'UTC')::int");
});

test("propostas não usa conversão que dependa do TimeZone da sessão", async () => {
  let sql = "";
  const client = { query: async (texto: string) => ((sql = texto), { rows: [] }) } as unknown as PoolClient;
  await new OrcamentosPostgres(client, "00000000-0000-4000-8000-000000000001", true, true, true).propostas();
  assert.doesNotMatch(sql, /criado_em::date|validado_em::date|extract\(year FROM o\.criado_em\)/);
  assert.match(sql, /o\.criado_em AT TIME ZONE 'UTC'/);
  assert.match(sql, /o\.validado_em AT TIME ZONE 'UTC'/);
});

const host = process.env.TRACO_POSTGRES_HOST;
const EMPRESA = "00000000-0000-4000-8000-000000000001";
const FUSOS_DA_SESSAO = ["UTC", "America/Sao_Paulo", "Asia/Tokyo", "Pacific/Kiritimati", "Pacific/Pago_Pago"];

const FRONTEIRAS: { criado: string; validado: string | null; solicitacao: string; entrega: string | null; ano: number }[] = [
  { criado: "2026-12-01T02:30:00Z", validado: "2026-12-01T02:59:59Z", solicitacao: "2026-12-01", entrega: "2026-12-01", ano: 2026 },
  { criado: "2026-11-30T23:59:59.999999Z", validado: "2026-12-01T00:00:00Z", solicitacao: "2026-11-30", entrega: "2026-12-01", ano: 2026 },
  { criado: "2027-01-01T00:00:00Z", validado: null, solicitacao: "2027-01-01", entrega: null, ano: 2027 },
  { criado: "2026-12-31T23:59:59Z", validado: "2027-01-01T00:00:01Z", solicitacao: "2026-12-31", entrega: "2027-01-01", ano: 2026 },
];

test("propostas fixa o dia e o ano em UTC, qualquer que seja o TimeZone da sessão",
  { skip: host ? false : "defina TRACO_POSTGRES_HOST (e, se preciso, TRACO_POSTGRES_PORT/USER/PASSWORD/DB)" },
  async (t) => {
    const pool = new Pool({
      host, port: Number(process.env.TRACO_POSTGRES_PORT ?? "5432"),
      user: process.env.TRACO_POSTGRES_USER ?? "postgres", password: process.env.TRACO_POSTGRES_PASSWORD ?? "teste",
      database: process.env.TRACO_POSTGRES_DB ?? "postgres",
    });
    const client = await pool.connect();
    t.after(async () => {
      client.release();
      await pool.end();
    });
    await client.query(`
      CREATE TEMP TABLE usuario (id uuid, nome text, email text);
      CREATE TEMP TABLE cliente (id uuid, empresa_id uuid, nome text, uf text);
      CREATE TEMP TABLE obra (id int, empresa_id uuid, nome text, cidade text, uf text, tipologia text, area_m2 numeric);
      CREATE TEMP TABLE orcamento_item (empresa_id uuid, orcamento_id uuid, descricao text, unidade text, quantidade numeric);
      CREATE TEMP TABLE orcamento (id uuid, empresa_id uuid, codigo text, titulo text, status text, cliente_id uuid,
        obra_id int, criado_por uuid, criado_em timestamptz, validado_em timestamptz);
    `);
    for (const [indice, fronteira] of FRONTEIRAS.entries()) {
      await client.query(`
        INSERT INTO orcamento (id, empresa_id, codigo, titulo, status, criado_em, validado_em)
        VALUES (gen_random_uuid(), $1, $2, 'Fictício', 'rascunho', $3, $4)
      `, [EMPRESA, `ORC-${indice}`, fronteira.criado, fronteira.validado]);
    }
    await client.query(`SELECT set_config('TimeZone', 'America/Sao_Paulo', false)`);
    const semFuso = await client.query<{ dia: string }>(
      "SELECT criado_em::date::text AS dia FROM orcamento WHERE codigo = 'ORC-0'",
    );
    assert.equal(semFuso.rows[0].dia, "2026-11-30", "a conversão sem fuso explícito segue a sessão");

    for (const fuso of FUSOS_DA_SESSAO) {
      await client.query(`SELECT set_config('TimeZone', $1, false)`, [fuso]);
      const propostas = await new OrcamentosPostgres(client, EMPRESA, true, true, true).propostas();
      assert.deepEqual(
        propostas.map(({ numero, solicitacao, entrega, ano }) => ({ numero, solicitacao, entrega, ano }))
          .sort((a, b) => a.numero.localeCompare(b.numero)),
        FRONTEIRAS.map((f, indice) => ({ numero: `ORC-${indice}`, solicitacao: f.solicitacao, entrega: f.entrega, ano: f.ano })),
        `sessão em ${fuso}`,
      );
    }
  });
