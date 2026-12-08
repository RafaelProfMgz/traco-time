import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client, Pool } from "pg";
import { lerComposicao, publicar, type Cliente } from "../../comandos/composicao/curadoria";
import { readConfig } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../empresa/application/empresa.service";
import { ErroAcesso } from "../empresa/domain/acesso";
import { AcessoPostgres } from "../empresa/infra/acesso-postgres";
import { ComposicoesService } from "./application/composicoes.service";
import { ComposicaoInvalida, type ItemComposicao, type NovaComposicao } from "./domain/composicao";
import { ComposicoesPostgres } from "./infra/composicoes-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 8): o dono semeia e publica as composições comuns; o papel de
// runtime (traco_app, sem BYPASSRLS) lê e grava as composições da empresa sob o RLS. As versões comuns ficam no banco
// (são imutáveis), com códigos únicos por execução.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra um PostgreSQL descartável" };
const porta = process.env.TRACO_POSTGRES_PORT ?? "5432";
const run = randomUUID().replaceAll("-", "").slice(0, 12);
const credenciais = {
  host, port: Number(porta), database: process.env.TRACO_POSTGRES_DB ?? "traco",
  user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
};
const dono = new Pool(credenciais);
const config = host ? readConfig({
  APP_ENV: "local", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099",
  DB_HOST: host, DB_PORT: porta, DB_NAME: credenciais.database, DB_USER: credenciais.user,
  DB_APP_USER: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
  DB_APP_PASSWORD: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
}) : undefined;

type Lado = { empresa: string; ator: Ator };
const lados = {} as Record<"A" | "B", Lado>;
let comercialDeA: Lado;
let postgres: PostgresService;
let composicoes: ComposicoesService;
const PISO = `piso-${run}`;
let pisoComumId = "";

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function membro(empresa: string, nome: string, grupo: string): Promise<Lado> {
  const uid = `composicao-${nome}-${run}`;
  const { id: usuario } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, `${uid}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = $3 AND empresa_id IS NULL",
    [empresa, usuario, grupo]);
  return { empresa, ator: { uid, usuario: { id: usuario, email: `${uid}@example.test`, nome: null }, origem: {} } };
}

async function semear(nome: "A" | "B"): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Composições ${nome} ${run}`]);
  return membro(empresa, nome, "admin");
}

async function comoDono<T>(executar: (db: Cliente) => Promise<T>) {
  const cliente = new Client(credenciais);
  await cliente.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await executar(cliente as unknown as Cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (erro) {
    await cliente.query("ROLLBACK");
    throw erro;
  } finally {
    await cliente.end();
  }
}

const gabarito = (campos: Record<string, unknown> = {}) => lerComposicao({
  ...JSON.parse(readFileSync("../docs/api/fixtures/gabarito-piso/composicao-piso.json", "utf8")), codigo: PISO, ...campos,
});

const material = (descricao: string, coeficiente = "1"): ItemComposicao => ({
  tipo: "material", codigo: "concreto", descricao, unidade: "m³", coeficiente: `${coeficiente}.0000000000`, especialidade: null,
  perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null,
});
const filha = (codigo: string): ItemComposicao => ({ ...material(`Serviço ${codigo}`), tipo: "servico", codigo, composicao_filha_codigo: codigo });

const daEmpresa = (codigo: string, campos: Partial<NovaComposicao> = {}): NovaComposicao => ({
  codigo, descricao: `Composição ${codigo}`, unidade: "m³", vigente_desde: "2026-01-01", usa_custo: "filhos",
  itens: [material("Concreto da empresa")], ...campos,
});

const criar = (lado: Lado, nova: NovaComposicao) => composicoes.criar(lado.ator, lado.empresa, () => ({ ok: true, valor: nova }));

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  composicoes = new ComposicoesService(new ComposicoesPostgres(acesso, new EmpresaService(undefined as never, acesso)));
  lados.A = await semear("A");
  lados.B = await semear("B");
  comercialDeA = await membro(lados.A.empresa, "A-comercial", "comercial");
  const publicada = await comoDono((db) => publicar(db, gabarito()));
  assert.equal(publicada.nova, true);
  assert.equal((await comoDono((db) => publicar(db, gabarito()))).nova, false, "republicar não duplica");
  pisoComumId = publicada.composicao.id;
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [Object.values(lados).map(({ empresa }) => empresa)]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`composicao-%-${run}`]);
  await dono.end();
  await postgres.onApplicationShutdown();
});

test("PostgreSQL real: A e B leem a composição comum do gabarito, com decimais na escala e perda zero declarada", opcoes, async () => {
  for (const { ator, empresa } of [lados.A, lados.B]) {
    const piso = await composicoes.obter(ator, empresa, { codigo: PISO, data_base: "2026-01-31" });
    assert.deepEqual([piso?.id, piso?.origem, piso?.versao, piso?.vigente_desde, piso?.usa_custo, piso?.unidade],
      [pisoComumId, "comum", 1, "2026-01-01", "filhos", "m³"]);
    assert.deepEqual(piso?.itens.map((i) => [i.tipo, i.unidade, i.coeficiente, i.especialidade, i.perda_pct, i.perda_inclusa_no_coeficiente]), [
      ["material", "m³", "1.0000000000", null, "0.0000", false], ["mao_de_obra", "h", "0.5000000000", "pedreiro", "0.0000", false],
    ]);
  }
  assert.equal(await composicoes.obter(lados.A.ator, lados.A.empresa, { codigo: PISO, data_base: "2025-12-31" }), null, "antes da vigência");
  assert.equal(await composicoes.obter(lados.A.ator, lados.A.empresa, { codigo: `nada-${run}`, data_base: "2026-01-31" }), null);
});

test("PostgreSQL real: traco_app não escreve na comum, nem altera ou apaga versão da empresa", opcoes, async () => {
  for (const sql of [
    `INSERT INTO composicao_comum_versao (codigo, versao, descricao, unidade, vigente_desde, usa_custo, fonte, conteudo_sha256)
     VALUES ('intruso-${run}', 1, 'x', 'm³', '2026-01-01', 'filhos', 'x', '${"a".repeat(64)}')`,
    `UPDATE composicao_comum_versao SET descricao = 'outra' WHERE id = '${pisoComumId}'`,
    `DELETE FROM composicao_comum_item WHERE versao_id = '${pisoComumId}'`,
    `INSERT INTO composicao_comum_item (versao_id, ordem, tipo, codigo, descricao, unidade, coeficiente)
     VALUES ('${pisoComumId}', 9, 'material', 'x', 'x', 'm³', 1)`,
    "UPDATE composicao_empresa_versao SET descricao = 'outra'",
    "DELETE FROM composicao_empresa_item",
  ]) {
    await assert.rejects(() => postgres.transaction((client) => client.query(sql)), (erro) => (erro as { code?: string }).code === "42501", sql);
  }
  await assert.rejects(() => dono.query("UPDATE composicao_comum_versao SET descricao = 'outra' WHERE id = $1", [pisoComumId]),
    (erro) => (erro as { code?: string }).code === "23000", "nem o dono altera a versão comum");
});

test("PostgreSQL real: composição privada de B não aparece para A (obter, listar e SQL direto sob o RLS)", opcoes, async () => {
  const codigo = `privada-b-${run}`;
  const deB = await criar(lados.B, daEmpresa(codigo, { itens: [material("Concreto exclusivo da Baluarte")] }));
  assert.ok("ok" in deB && deB.ok.origem === "empresa" && deB.ok.versao === 1);
  assert.equal((await composicoes.obter(lados.B.ator, lados.B.empresa, { codigo, data_base: "2026-06-01" }))?.id, deB.ok.id);
  assert.equal(await composicoes.obter(lados.A.ator, lados.A.empresa, { codigo, data_base: "2026-06-01" }), null);
  assert.deepEqual(await composicoes.listar(lados.A.ator, lados.A.empresa, codigo), []);
  await assert.rejects(() => composicoes.listar(lados.A.ator, lados.B.empresa, codigo),
    (erro) => erro instanceof ErroAcesso && erro.status === 403);
  const vistas = await postgres.transaction(async (client) => {
    await client.query("SELECT set_config('app.empresa_id', $1, true)", [lados.A.empresa]);
    const versoes = await client.query("SELECT count(*)::int AS n FROM composicao_empresa_versao WHERE id = $1", [deB.ok.id]);
    const itens = await client.query("SELECT count(*)::int AS n FROM composicao_empresa_item WHERE versao_id = $1", [deB.ok.id]);
    return [versoes.rows[0].n, itens.rows[0].n];
  });
  assert.deepEqual(vistas, [0, 0]);
  await assert.rejects(() => postgres.transaction(async (client) => {
    await client.query("SELECT set_config('app.empresa_id', $1, true)", [lados.A.empresa]);
    await client.query(`INSERT INTO composicao_empresa_versao (empresa_id, codigo, versao, descricao, unidade, vigente_desde, usa_custo)
      VALUES ($1, 'invasora', 1, 'x', 'm³', '2026-01-01', 'filhos')`, [lados.B.empresa]);
  }), (erro) => (erro as { code?: string }).code === "42501", "RLS recusa gravar em nome de B");
});

test("PostgreSQL real: a vigência escolhe a versão certa e a empresa sobrepõe a comum de mesmo código", opcoes, async () => {
  const { A, B } = lados;
  const v1 = await criar(A, daEmpresa(PISO, { vigente_desde: "2026-02-01", itens: [material("Concreto A v1", "2")] }));
  const v2 = await criar(A, daEmpresa(PISO, { vigente_desde: "2026-04-01", itens: [material("Concreto A v2", "3")] }));
  assert.ok("ok" in v1 && "ok" in v2);
  assert.deepEqual([v1.ok.versao, v2.ok.versao], [1, 2]);
  const em = async (lado: Lado, data_base: string, origens?: ("empresa" | "comum")[]) => {
    const c = await composicoes.obter(lado.ator, lado.empresa, { codigo: PISO, data_base, origens });
    return c && [c.origem, c.versao, c.itens[0].coeficiente];
  };
  assert.deepEqual(await em(A, "2026-01-31"), ["comum", 1, "1.0000000000"], "antes da empresa, vale a comum");
  assert.deepEqual(await em(A, "2026-02-01"), ["empresa", 1, "2.0000000000"]);
  assert.deepEqual(await em(A, "2026-03-31"), ["empresa", 1, "2.0000000000"]);
  assert.deepEqual(await em(A, "2026-04-01"), ["empresa", 2, "3.0000000000"]);
  assert.deepEqual(await em(A, "2026-04-01", ["comum"]), ["comum", 1, "1.0000000000"]);
  assert.equal(await em(A, "2026-01-31", ["empresa"]), null);
  assert.deepEqual(await em(B, "2026-04-01"), ["comum", 1, "1.0000000000"], "B não vê a versão de A");

  const varias = await composicoes.obterVarias(A.ator, A.empresa, { codigos: [PISO, `nada-${run}`], data_base: "2026-04-01" });
  assert.deepEqual([...varias.keys()], [PISO]);
  assert.deepEqual((await composicoes.listar(A.ator, A.empresa, PISO)).map((c) => c.versao), [2, 1]);

  const recuo = await criar(A, daEmpresa(PISO, { vigente_desde: "2026-03-01" }));
  assert.ok("invalido" in recuo && JSON.stringify(recuo.invalido).includes("a vigência só avança"));
  await assert.rejects(() => composicoes.criar(comercialDeA.ator, A.empresa, () => ({ ok: true, valor: daEmpresa(`x-${run}`) })),
    (erro) => erro instanceof ErroAcesso && erro.status === 403, "comercial não tem insumo:gerenciar");
});

test("PostgreSQL real: filha inexistente e ciclo de filhas são recusados (empresa e comum)", opcoes, async () => {
  const { A } = lados;
  const [x, y, z] = ["x", "y", "z"].map((nome) => `${nome}-${run}`);
  const semFilha = await criar(A, daEmpresa(x, { itens: [filha(y)] }));
  assert.ok("invalido" in semFilha && JSON.stringify(semFilha.invalido).includes(`${y} não encontrada`));
  assert.ok("ok" in await criar(A, daEmpresa(y)));
  assert.ok("ok" in await criar(A, daEmpresa(x, { itens: [filha(y)] })));
  assert.ok("ok" in await criar(A, daEmpresa(z, { itens: [filha(x), filha(PISO)] })), "filha comum vale para a empresa");
  const ciclo = await criar(A, daEmpresa(y, { vigente_desde: "2026-05-01", itens: [material("Concreto"), filha(z)] }));
  assert.ok("invalido" in ciclo);
  assert.deepEqual(ciclo.invalido.map((d) => [(d as { loc: unknown[] }).loc.join("."), (d as { msg: string }).msg]),
    [["body.itens.1.composicao_filha_codigo", `Value error, ciclo de composições: ${y} -> ${z} -> ${x} -> ${y}`]]);
  assert.deepEqual((await composicoes.listar(A.ator, A.empresa, y)).map((c) => c.versao), [1], "nada gravado");

  const comumFilha = `comum-filha-${run}`;
  await comoDono((db) => publicar(db, gabarito({ codigo: comumFilha })));
  await comoDono((db) => publicar(db, gabarito({ codigo: `comum-mae-${run}`, itens: [{ ...filha(comumFilha), coeficiente: "1" }] })));
  await assert.rejects(() => comoDono((db) => publicar(db, gabarito({
    codigo: comumFilha, vigente_desde: "2026-02-01", itens: [{ ...filha(`comum-mae-${run}`), coeficiente: "1" }],
  }))), (erro) => erro instanceof ComposicaoInvalida && JSON.stringify(erro.detail).includes("ciclo de composições"));
  await assert.rejects(() => comoDono((db) => publicar(db, gabarito({
    codigo: `comum-orfa-${run}`, itens: [{ ...filha(y), coeficiente: "1" }],
  }))), (erro) => erro instanceof ComposicaoInvalida && JSON.stringify(erro.detail).includes("não encontrada"),
  "a comum não cita composição de empresa");
});
