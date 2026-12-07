import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client, Pool } from "pg";
import { publicar, retirar, type Cliente } from "../../../comandos/catalogo/curadoria";
import { lerObraModelo } from "../../../comandos/catalogo/modelo";
import { readConfig } from "../../../infra/config/config";
import { PostgresService } from "../../../infra/database/postgres.service";
import type { AcervoPublico } from "../../acervo/acervo.module";
import { CatalogoService } from "../../acervo/application/catalogo.service";
import { CatalogoPostgres } from "../../acervo/infra/catalogo-postgres";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { CandidatosFalsos, ModeloFalso, RankingFalso, SEGREDO, validarChavesFalso } from "../application/dobles";
import { PlanejamentoService } from "../application/planejamento.service";
import { MENSAGEM_FONTE, type Base, type Chaves } from "../domain/planejamento";
import { CatalogoDoAcervo } from "./catalogo-comum";
import { PlanejamentoPostgres } from "./planejamento-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 7): o dono semeia e publica a obra-modelo; o papel de runtime
// (traco_app, sem BYPASSRLS) lê as obras privadas sob o RLS e o catálogo comum. O índice e o ranking são dublês: o índice
// devolve de propósito os ids de A e B para qualquer empresa, para provar que o Postgres corta a obra de outra empresa.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra um PostgreSQL descartável" };
const porta = process.env.TRACO_POSTGRES_PORT ?? "5432";
const run = randomUUID().replaceAll("-", "").slice(0, 12);
const credenciais = {
  host, port: Number(porta), database: process.env.TRACO_POSTGRES_DB ?? "traco",
  user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
};
const dono = new Pool(credenciais);
const configDe = (porta_: string) => readConfig({
  APP_ENV: "local", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099",
  DB_HOST: host, DB_PORT: porta_, DB_NAME: credenciais.database, DB_USER: credenciais.user,
  DB_APP_USER: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
  DB_APP_PASSWORD: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
});

type Lado = { empresa: string; ator: Ator; obra: number };
const lados = {} as Record<"A" | "B" | "C", Lado>;
const TIPOLOGIA = `Galpão combinado ${run}`;
let versaoId = "";
let postgres: PostgresService;
let foraDoAr: PostgresService;
let servico: PlanejamentoService;
let semCatalogo: PlanejamentoService;
let ranking: RankingFalso;

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function semear(nome: "A" | "B" | "C", comObra: boolean): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Combinada ${nome} ${run}`]);
  const uid = `combinada-${nome}-${run}`;
  const { id: usuario } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, `${uid}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = 'comercial' AND empresa_id IS NULL",
    [empresa, usuario]);
  const obra = comObra ? (await um<{ id: number }>(
    "INSERT INTO obra (empresa_id, nome, tipologia, uf, area_m2) VALUES ($1, $2, $3, 'MT', 1000) RETURNING id",
    [empresa, `Galpão privado ${nome} ${run}`, TIPOLOGIA])).id : 0;
  return { empresa, ator: { uid, usuario: { id: usuario, email: `${uid}@example.test`, nome: null }, origem: {} }, obra };
}

async function comoDono<T>(executar: (db: Cliente) => Promise<T>) {
  const cliente = new Client(credenciais);
  await cliente.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await executar(cliente as unknown as Cliente);
    await cliente.query("COMMIT");
    return resultado;
  } finally {
    await cliente.end();
  }
}

/** O catálogo pela mesma leitura que o módulo de acervo expõe em `AcervoPublico.listarModelos`. */
function acervoCom(banco: PostgresService): AcervoPublico {
  const acesso = new AcessoPostgres(banco);
  const catalogo = new CatalogoService(new CatalogoPostgres(acesso, new EmpresaService(undefined as never, acesso)));
  return { listarModelos: (ator, empresa, filtro, limite) => catalogo.listar(ator, empresa, filtro, limite) } as AcervoPublico;
}

function planejar(banco: PostgresService, catalogo: PostgresService) {
  const acesso = new AcessoPostgres(banco);
  return new PlanejamentoService({
    dados: new PlanejamentoPostgres(acesso, new EmpresaService(undefined as never, acesso)),
    candidatos: new CandidatosFalsos(new Proxy({}, { get: () => [lados.A.obra, lados.B.obra] })),
    catalogo: new CatalogoDoAcervo(acervoCom(catalogo)),
    ranking,
    modelo: new ModeloFalso(),
    validarChaves: validarChavesFalso,
    nomeDoModelo: "modelo-teste",
    segredoDaRevisao: SEGREDO,
  });
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(configDe(porta));
  foraDoAr = new PostgresService({ ...configDe("1"), timeout: 500 });
  ranking = new RankingFalso((_, lista) => lista.map((c, i) => ({ id: c.id, similaridade: 95 - i, comparados: [], ausentes: [] })));
  lados.A = await semear("A", true);
  lados.B = await semear("B", true);
  lados.C = await semear("C", false);
  const modelo = lerObraModelo({
    ...JSON.parse(readFileSync("src/comandos/catalogo/modelo-ficticio.json", "utf8")), codigo: `galpao-combinado-${run}`, tipologia: TIPOLOGIA,
  });
  versaoId = (await comoDono((db) => publicar(db, modelo))).id;
  servico = planejar(postgres, postgres);
  semCatalogo = planejar(postgres, foraDoAr);
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [Object.values(lados).map(({ empresa }) => empresa)]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`combinada-%-${run}`]);
  if (versaoId) await comoDono((db) => retirar(db, versaoId, "fim do teste de integração"));
  await dono.end();
  await postgres.onApplicationShutdown();
  await foraDoAr.onApplicationShutdown();
});

const chaves: Chaves = {
  tipologia: "", area: "1000", capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: "MT",
};

async function buscar(alvo: PlanejamentoService, lado: Lado, base: Base) {
  const acesso = await alvo.acessar(lado.ator, lado.empresa);
  const r = await alvo.semelhantes(lado.ator, acesso, { ...chaves, tipologia: TIPOLOGIA }, base);
  return { ...r, lista: r.semelhantes.map((s) => [s.origem, s.obra.id, s.modelo_versao_id]) };
}

test("PostgreSQL real: minhas só traz a obra da própria empresa, mesmo com o índice devolvendo a de outra", opcoes, async () => {
  const { A, B, C } = lados;
  assert.deepEqual((await buscar(servico, A, "minhas")).lista, [["privada", A.obra, null]]);
  assert.deepEqual(ranking.chamadas.at(-1)?.candidatos.map(({ id }) => id), [String(A.obra)], "a obra de B nem chega ao ranking de A");
  assert.deepEqual((await buscar(servico, B, "minhas")).lista, [["privada", B.obra, null]]);
  assert.deepEqual((await buscar(servico, C, "minhas")).lista, []);
});

test("PostgreSQL real: comum traz a mesma versão publicada para A, B e a empresa vazia C", opcoes, async () => {
  for (const lado of Object.values(lados)) {
    const r = await buscar(servico, lado, "comum");
    assert.deepEqual(r.lista, [["comum", null, Number(versaoId)]]);
    assert.equal(r.semelhantes[0].obra.nome, "Galpão-modelo de teste");
    assert.deepEqual(r.fontes_indisponiveis, []);
  }
});

test("PostgreSQL real: ambas põe a privada primeiro e completa com o catálogo; C recebe só o modelo", opcoes, async () => {
  const { A, B, C } = lados;
  assert.deepEqual((await buscar(servico, A, "ambas")).lista, [["privada", A.obra, null], ["comum", null, Number(versaoId)]]);
  assert.deepEqual((await buscar(servico, B, "ambas")).lista, [["privada", B.obra, null], ["comum", null, Number(versaoId)]]);
  assert.deepEqual((await buscar(servico, C, "ambas")).lista, [["comum", null, Number(versaoId)]]);
});

test("PostgreSQL real: catálogo fora do ar vira fonte indisponível em ambas e 503 em comum", opcoes, async () => {
  const { A } = lados;
  const r = await buscar(semCatalogo, A, "ambas");
  assert.deepEqual(r.lista, [["privada", A.obra, null]]);
  assert.deepEqual(r.fontes_indisponiveis, [{ fonte: "comum", mensagem: MENSAGEM_FONTE.comum }]);
  await assert.rejects(buscar(semCatalogo, A, "comum"), (erro) => (erro as Error).message === MENSAGEM_FONTE.comum);
});

test("PostgreSQL real: versão retirada some da base comum", opcoes, async () => {
  const outra = await comoDono((db) => publicar(db, lerObraModelo({
    ...JSON.parse(readFileSync("src/comandos/catalogo/modelo-ficticio.json", "utf8")), codigo: `galpao-retirado-${run}`, tipologia: TIPOLOGIA,
  })));
  await comoDono((db) => retirar(db, outra.id, "teste de retirada"));
  const r = await buscar(servico, lados.C, "comum");
  assert.deepEqual(r.lista, [["comum", null, Number(versaoId)]]);
});
