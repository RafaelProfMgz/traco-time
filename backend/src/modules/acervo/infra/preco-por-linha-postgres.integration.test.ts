import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../../infra/config/config";
import { PostgresService } from "../../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { PrecoPorLinhaService } from "../application/preco-por-linha.service";
import { PrecoPorLinhaPostgres } from "./preco-por-linha-postgres";

// Integração com o PostgreSQL do Compose (migrações aplicadas): o dono semeia, o papel de runtime (sujeito ao RLS) resolve.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra o PostgreSQL do Compose" };
const porta = process.env.TRACO_POSTGRES_PORT ?? "5432";
const run = randomUUID().replaceAll("-", "");

const dono = new Pool({
  host, port: Number(porta), database: process.env.TRACO_POSTGRES_DB ?? "traco",
  user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
});
const config = host ? readConfig({
  APP_ENV: "local", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099",
  DB_HOST: host, DB_PORT: porta, DB_NAME: process.env.TRACO_POSTGRES_DB ?? "traco",
  DB_USER: process.env.TRACO_POSTGRES_USER ?? "traco",
  DB_APP_USER: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
  DB_APP_PASSWORD: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
}) : undefined;

type Lado = { empresa: string; ator: Ator; fornecedor: string };
const lados = {} as Record<"A" | "B", Lado>;
let semPreco: Ator;
let postgres: PostgresService;
let servico: PrecoPorLinhaService;

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function usuario(empresa: string, nome: string, grupo: string): Promise<Ator> {
  const uid = `preco-linha-${nome}-${run}`;
  const { id } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, `${uid}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = $3 AND empresa_id IS NULL",
    [empresa, id, grupo]);
  return { uid, usuario: { id, email: `${uid}@example.test`, nome: null }, origem: {} };
}

/** A e B cadastram os mesmos códigos e descrições com preços diferentes: o de B nunca pode aparecer para A. */
async function semear(nome: "A" | "B", concreto: string, hora: string, cimento: string): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Preço por linha ${nome} ${run}`]);
  const ator = await usuario(empresa, nome, "comercial");
  const { id: documento } = await um<{ id: number }>(`
    INSERT INTO documento (empresa_id, nome_arquivo, s3_key, sha256, status)
    VALUES ($1, $2, $3, $4, 'concluido') RETURNING id
  `, [empresa, `Tabela ${nome}.xlsx`, `preco-linha/${run}/${nome}`, `${run}${nome}`.padEnd(64, "0")]);
  const { id: insumo } = await um(`
    INSERT INTO insumo (empresa_id, codigo, descricao, unidade, categoria) VALUES ($1, 'CON-01', 'Concreto de Téste', 'm³', 'material')
    RETURNING id
  `, [empresa]);
  const { id: cimentoId } = await um(`
    INSERT INTO insumo (empresa_id, codigo, descricao, unidade, categoria) VALUES ($1, 'CIM-01', 'Cimento CP-II', 'saco', 'material')
    RETURNING id
  `, [empresa]);
  const tabela = (linha: number, descricao: string, unidade: string, preco: string, vigencia: string, insumoId: string | null) =>
    dono.query(`
      INSERT INTO custo_insumo_referencia (empresa_id, documento_id, aba, linha, categoria, descricao, descricao_normalizada,
        unidade, preco_unitario, status, vigente_desde, insumo_id)
      VALUES ($1, $2, 'Preços', $3, 'material', $4, $5, $6, $7, 'aprovado', $8, $9)
    `, [empresa, documento, linha, descricao, descricao.toLowerCase().normalize("NFKD").replace(/[^\x00-\x7f]/g, ""),
      unidade, preco, vigencia, insumoId]);
  await tabela(1, "Concreto de teste", "m³", "280.00", "2025-06-01", insumo);
  await tabela(2, "Concreto de teste", "m³", concreto, "2026-01-01", insumo);
  await tabela(3, "Concreto de teste", "m³", "999.00", "2026-03-01", insumo);
  await tabela(4, "Mao de obra de teste", "h", hora, "2026-01-01", null);
  const { id: fornecedor } = await um("INSERT INTO fornecedor (empresa_id, razao_social) VALUES ($1, $2) RETURNING id",
    [empresa, `Fornecedor ${nome}`]);
  await dono.query("INSERT INTO insumo_fornecedor (empresa_id, insumo_id, fornecedor_id, preco, vigente_desde) VALUES ($1, $2, $3, $4, '2026-01-02')",
    [empresa, cimentoId, fornecedor, cimento]);
  return { empresa, ator, fornecedor };
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  const semSinapi = async () => assert.fail("estes pedidos não habilitam a fonte sinapi");
  servico = new PrecoPorLinhaService(new PrecoPorLinhaPostgres(acesso, new EmpresaService(undefined as never, acesso)),
    { consultarCodigos: semSinapi, abrirComposicao: semSinapi });
  lados.A = await semear("A", "300.00", "40.00", "31.00");
  lados.B = await semear("B", "777.00", "77.00", "77.00");
  semPreco = await usuario(lados.A.empresa, "engenheiro", "engenheiro");
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [Object.values(lados).map(({ empresa }) => empresa)]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`preco-linha-%-${run}`]);
  await dono.end();
  await postgres.onApplicationShutdown();
});

const linhas = [
  { codigo: "CON-01", descricao: "Concreto", unidade: "m³" },
  { descricao: "Mão de obra de teste", unidade: "h" },
  { descricao: "cimento  cp-ii.", unidade: "SACO" },
  { codigo: "CON-01", unidade: "kg" },
];

test("PostgreSQL real: a empresa A resolve só os próprios preços, na vigência da data-base", opcoes, async () => {
  const { A, B } = lados;
  const resultado = await servico.resolver(A.ator, A.empresa, { data_base: "2026-01-31", linhas });
  assert.equal(resultado.pode_ver_precos, true);
  assert.deepEqual(resultado.linhas.map((l) => [l.situacao, l.motivo, l.fonte, l.preco_unitario, l.vigente_desde]), [
    ["precificado", "codigo_unidade", "tabela_propria", "300.0000", "2026-01-01"],
    ["precificado", "descricao_unidade", "tabela_propria", "40.0000", "2026-01-01"],
    ["precificado", "descricao_unidade", "fornecedor", "31.0000", "2026-01-02"],
    ["pendente", "unidade_divergente", null, null, null],
  ]);
  assert.equal(resultado.linhas[2].fornecedor_id, A.fornecedor);
  assert.equal(JSON.stringify(resultado).includes(B.fornecedor), false);

  const comFornecedorDeB = await servico.resolver(A.ator, A.empresa, {
    data_base: "2026-01-31", fontes: ["fornecedor"], fornecedores: [B.fornecedor], linhas: [linhas[2]],
  });
  assert.deepEqual([comFornecedorDeB.linhas[0].situacao, comFornecedorDeB.linhas[0].motivo], ["pendente", "sem_preco"]);
});

test("PostgreSQL real: membro de A não resolve na empresa B", opcoes, async () => {
  const { A, B } = lados;
  await assert.rejects(() => servico.resolver(A.ator, B.empresa, { data_base: "2026-01-31", linhas }),
    (erro) => erro instanceof ErroAcesso && [403, 404].includes(erro.status));
});

test("PostgreSQL real: sem orcamento:criar recusa; o RLS isola mesmo sem o filtro da consulta", opcoes, async () => {
  const { A, B } = lados;
  await assert.rejects(() => servico.resolver(semPreco, A.empresa, { data_base: "2026-01-31", linhas }),
    (erro) => erro instanceof ErroAcesso && erro.status === 403);
  const contagem = await postgres.transaction(async (client) => {
    await client.query("SELECT set_config('app.empresa_id', $1, true)", [A.empresa]);
    const { rows } = await client.query<{ total: number }>(
      "SELECT count(*)::int AS total FROM custo_insumo_referencia WHERE empresa_id = $1 UNION ALL "
      + "SELECT count(*)::int FROM custo_insumo_referencia WHERE empresa_id = $2", [A.empresa, B.empresa]);
    return rows.map(({ total }) => total);
  });
  assert.deepEqual(contagem, [4, 0]);
});
