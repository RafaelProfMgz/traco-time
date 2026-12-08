import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../../infra/config/config";
import { PostgresService } from "../../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../application/empresa.service";
import { ErroAcesso, type Vinculo } from "../domain/acesso";
import { AcessoPostgres } from "./acesso-postgres";

// Integração com um PostgreSQL migrado: o dono semeia, o papel de runtime (sujeito ao RLS) autoriza.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra um PostgreSQL migrado" };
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

let postgres: PostgresService;
let acesso: AcessoPostgres;
let service: EmpresaService;
const empresas: string[] = [];

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function empresa(nome: string) {
  const { id } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Grupos ${nome} ${run}`]);
  empresas.push(id);
  return id;
}

async function grupoPersonalizado(empresaId: string, codigo: string, permissoes: string[]) {
  const { id } = await um("INSERT INTO grupo (empresa_id, codigo, nome) VALUES ($1, $2, $2) RETURNING id", [empresaId, codigo]);
  await dono.query("INSERT INTO grupo_permissao (grupo_id, permissao_id) SELECT $1, id FROM permissao WHERE codigo = ANY($2::text[])",
    [id, permissoes]);
  return id;
}

async function grupoSistema(codigo: string) {
  return (await um("SELECT id FROM grupo WHERE codigo = $1 AND empresa_id IS NULL", [codigo])).id;
}

async function usuario(nome: string, empresaId: string, grupoId: string): Promise<Ator> {
  const uid = `grupos-${nome}-${run}`;
  const email = `${uid}@example.test`;
  const { id } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, email]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) VALUES ($1, $2, $3)", [empresaId, id, grupoId]);
  return { uid, usuario: { id, email, nome: null }, origem: { ip: "203.0.113.9" } };
}

function autorizar(ator: Ator, empresaId?: string, permissao?: string) {
  return acesso.transacao((tx) => service.autorizar(tx, ator, empresaId, permissao));
}

function negado(resultado: { empresa: Vinculo } | { erro: ErroAcesso }) {
  assert.ok("erro" in resultado, "esperava acesso negado");
  return [resultado.erro.status, resultado.erro.message];
}

async function motivos(ator: Ator) {
  const { rows } = await dono.query<{ empresa_id: string; motivo: string }>(
    "SELECT empresa_id, motivo FROM log_acesso WHERE firebase_uid = $1 AND evento = 'acesso_negado' ORDER BY id",
    [ator.uid]);
  return rows.map((linha) => [linha.empresa_id, linha.motivo]);
}

let alfa: string;
let beta: string;
let orcamentista: Ator;
let engenheiro: Ator;
let deBeta: Ator;
let grupoTrocado: Ator;
let duplo: Ator;

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  acesso = new AcessoPostgres(postgres);
  service = new EmpresaService(undefined as never, acesso);
  alfa = await empresa("Alfa");
  beta = await empresa("Beta");
  const grupoAlfa = await grupoPersonalizado(alfa, `orcamentista-${run}`.slice(0, 40), ["orcamento:criar", "orcamento:ver"]);
  const grupoBeta = await grupoPersonalizado(beta, `auditor-${run}`.slice(0, 40), ["log:ver"]);
  orcamentista = await usuario("orcamentista", alfa, grupoAlfa);
  engenheiro = await usuario("engenheiro", alfa, await grupoSistema("engenheiro"));
  deBeta = await usuario("beta", beta, grupoBeta);
  grupoTrocado = await usuario("trocado", alfa, grupoBeta);
  duplo = await usuario("duplo", alfa, grupoAlfa);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) VALUES ($1, $2, $3)", [beta, duplo.usuario.id, grupoBeta]);
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [empresas]);
  await dono.query("DELETE FROM log_acesso WHERE firebase_uid LIKE $1", [`grupos-%-${run}`]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`grupos-%-${run}`]);
  await dono.end();
  await postgres.onApplicationShutdown();
});

describe("EmpresaService.autorizar com RLS real", opcoes, () => {
  test("grupo personalizado da empresa passa, com e sem X-Empresa-Id", async () => {
    for (const cabecalho of [undefined, alfa]) {
      const resultado = await autorizar(orcamentista, cabecalho, "orcamento:criar");
      assert.ok("empresa" in resultado, JSON.stringify(resultado));
      assert.equal(resultado.empresa.id, alfa);
      assert.equal(resultado.empresa.grupo, `orcamentista-${run}`.slice(0, 40));
      assert.deepEqual(resultado.empresa.permissoes, ["orcamento:criar", "orcamento:ver"]);
    }
    assert.deepEqual(negado(await autorizar(orcamentista, alfa, "membro:gerenciar")), [403, "Sem permissão"]);
    assert.deepEqual(await motivos(orcamentista), [[alfa, "sem_permissao:membro:gerenciar"]]);
  });

  test("usuário de outra empresa continua barrado", async () => {
    assert.deepEqual(negado(await autorizar(deBeta, alfa)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(negado(await autorizar(orcamentista, beta)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(await motivos(deBeta), [[alfa, "sem_vinculo"]]);
    const proprio = await autorizar(deBeta, beta, "log:ver");
    assert.ok("empresa" in proprio);
    assert.equal(proprio.empresa.id, beta);
  });

  test("grupo personalizado de outra empresa não vale como vínculo", async () => {
    assert.deepEqual(negado(await autorizar(grupoTrocado, alfa)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(await motivos(grupoTrocado), [[alfa, "sem_vinculo"]]);
  });

  test("grupo de sistema segue funcionando", async () => {
    const resultado = await autorizar(engenheiro, alfa, "projeto:importar");
    assert.ok("empresa" in resultado);
    assert.equal(resultado.empresa.grupo, "engenheiro");
    assert.ok(resultado.empresa.permissoes.includes("projeto:importar"));
    assert.deepEqual(negado(await autorizar(engenheiro, alfa, "preco:ver")), [403, "Sem permissão"]);
  });
});

describe("EmpresaService.perfil com RLS real", opcoes, () => {
  const resumo = async (ator: Ator) => (await service.perfil(ator)).empresas
    .map(({ id, grupo, permissoes }) => ({ id, grupo, permissoes }));

  test("usuário só com grupo personalizado vê a empresa e as permissões do grupo", async () => {
    assert.deepEqual(await resumo(orcamentista),
      [{ id: alfa, grupo: `orcamentista-${run}`.slice(0, 40), permissoes: ["orcamento:criar", "orcamento:ver"] }]);
  });

  test("usuário em duas empresas vê as duas, cada uma com o próprio grupo", async () => {
    assert.deepEqual(await resumo(duplo), [
      { id: alfa, grupo: `orcamentista-${run}`.slice(0, 40), permissoes: ["orcamento:criar", "orcamento:ver"] },
      { id: beta, grupo: `auditor-${run}`.slice(0, 40), permissoes: ["log:ver"] },
    ]);
  });

  test("membro de uma empresa não enxerga o grupo de outra", async () => {
    assert.deepEqual(await resumo(grupoTrocado), []);
    assert.deepEqual((await resumo(deBeta)).map(({ id }) => id), [beta]);
  });

  test("grupo de sistema segue aparecendo", async () => {
    const [empresa, ...resto] = await resumo(engenheiro);
    assert.deepEqual(resto, []);
    assert.equal(empresa.id, alfa);
    assert.equal(empresa.grupo, "engenheiro");
    assert.ok(empresa.permissoes.includes("projeto:importar"));
  });
});
