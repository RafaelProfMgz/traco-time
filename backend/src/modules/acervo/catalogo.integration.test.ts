import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client, Pool, type PoolClient } from "pg";
import { publicar, retirar, type Cliente } from "../../comandos/catalogo/curadoria";
import { lerObraModelo } from "../../comandos/catalogo/modelo";
import { readConfig } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../empresa/application/empresa.service";
import { ErroAcesso } from "../empresa/domain/acesso";
import { AcessoPostgres } from "../empresa/infra/acesso-postgres";
import { AcervoService } from "./application/acervo.service";
import { CatalogoService } from "./application/catalogo.service";
import { OrcamentosService } from "./application/orcamentos.service";
import type { OrcamentoNovo } from "./domain/orcamento";
import { AcervoPostgres } from "./infra/acervo-postgres";
import { CatalogoPostgres } from "./infra/catalogo-postgres";
import { OrcamentosEscritaPostgres, OrcamentosEscritaTx } from "./infra/orcamentos-escrita-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 7 aplicadas): o dono semeia e faz a curadoria; o papel de
// runtime (traco_app, sem BYPASSRLS) lê o catálogo e grava orçamentos sob o RLS. As versões publicadas aqui ficam no
// banco (são imutáveis) já retiradas, com código e tipologia únicos por execução.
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

type Lado = { empresa: string; ator: Ator; obra: number };
const lados = {} as Record<"A" | "B" | "C", Lado>;
const TIPOLOGIA = `Galpão de ensaio ${run}`;
let versaoId = "";
let postgres: PostgresService;
let catalogo: CatalogoService;
let orcamentos: OrcamentosService;
let acervo: AcervoService;

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function semear(nome: "A" | "B" | "C", comObra: boolean): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Catálogo ${nome} ${run}`]);
  const uid = `catalogo-${nome}-${run}`;
  const { id: usuario } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, `${uid}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = 'comercial' AND empresa_id IS NULL",
    [empresa, usuario]);
  const obra = comObra ? (await um<{ id: number }>(
    "INSERT INTO obra (empresa_id, nome, tipologia, uf, area_m2) VALUES ($1, $2, 'Galpão', 'MT', 1000) RETURNING id",
    [empresa, `Galpão privado ${nome}`])).id : 0;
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

const pedido = (campos: Partial<OrcamentoNovo>): OrcamentoNovo => ({
  titulo: "Piso de teste", pedido_texto: "Galpão de 1.000 m² em MT", pedido_md: null, referencias: [], referencias_comuns: [],
  itens: [{ descricao: "Concreto de teste", unidade: "m³", quantidade: "100", custo_unitario: null, estatistica_quantidade: "mediana",
    estatistica_custo: null, ajustado: false, n_obras: 1, origens: [] }],
  ...campos,
});

const criar = (lado: Lado, campos: Partial<OrcamentoNovo>) => orcamentos.criar(lado.ator, lado.empresa, () => ({ ok: true, valor: pedido(campos) }));

const ficha = async (lado: Lado, id: string) =>
  await acervo.consultar(lado.ator, lado.empresa, { tipo: "orcamento", id }) as { referencias: unknown[]; referencias_comuns: { modelo_versao_id: number; estado: string; similaridade: string }[] };

const recusa = (status: number, mensagem?: string) => (erro: unknown) =>
  erro instanceof ErroAcesso && erro.status === status && (mensagem === undefined || erro.message === mensagem);

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  const empresas = new EmpresaService(undefined as never, acesso);
  catalogo = new CatalogoService(new CatalogoPostgres(acesso, empresas));
  orcamentos = new OrcamentosService(new OrcamentosEscritaPostgres(acesso, empresas));
  acervo = new AcervoService(new AcervoPostgres(acesso, empresas));
  lados.A = await semear("A", true);
  lados.B = await semear("B", true);
  lados.C = await semear("C", false);
  const modelo = lerObraModelo({
    ...JSON.parse(readFileSync("src/comandos/catalogo/modelo-ficticio.json", "utf8")), codigo: `galpao-piso-teste-${run}`, tipologia: TIPOLOGIA,
  });
  const publicada = await comoDono((db) => publicar(db, modelo));
  assert.equal(publicada.nova, true);
  assert.deepEqual(await comoDono((db) => publicar(db, modelo)), { ...publicada, nova: false }, "republicar não duplica");
  versaoId = publicada.id;
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [Object.values(lados).map(({ empresa }) => empresa)]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`catalogo-%-${run}`]);
  if (versaoId) await comoDono((db) => retirar(db, versaoId, "fim do teste de integração"));
  await dono.end();
  await postgres.onApplicationShutdown();
});

test("PostgreSQL real: A, B e a empresa vazia C leem a mesma versão pública, com filtros", opcoes, async () => {
  const vistos = [];
  for (const lado of [lados.A, lados.B, lados.C]) {
    const lista = await catalogo.listar(lado.ator, lado.empresa, { tipologia: TIPOLOGIA.toUpperCase().normalize("NFD").replace(/\p{M}/gu, ""), uf: "MT", area_m2: "1000" });
    vistos.push(lista.map((m) => [m.id, m.versao, m.estado, m.porte_min_m2, m.porte_max_m2, m.data_base]));
  }
  assert.deepEqual(vistos, Array(3).fill([[Number(versaoId), 1, "publicada", "500.0000", "2000.0000", "2026-01"]]));
  assert.deepEqual(await catalogo.listar(lados.C.ator, lados.C.empresa, { tipologia: TIPOLOGIA, area_m2: "2000.0001" }), []);
  assert.deepEqual(await catalogo.listar(lados.C.ator, lados.C.empresa, { tipologia: TIPOLOGIA, uf: "GO" }), []);
  const detalhe = await catalogo.detalhar(lados.B.ator, lados.B.empresa, versaoId);
  assert.deepEqual(detalhe.quantitativos, [
    { item: "Concreto de teste", unidade: "m³", quantidade: "100.0000" }, { item: "Mão de obra de teste", unidade: "h", quantidade: "50.0000" },
  ]);
  assert.deepEqual(detalhe.fatores.map((f) => [f.insumo, f.unidade, f.por_unidade, f.fator]),
    [["Concreto de teste", "m³", "m²", "0.1000000000"], ["Mão de obra de teste", "h", "m²", "0.0500000000"]]);
  await assert.rejects(() => catalogo.detalhar(lados.A.ator, lados.B.empresa, versaoId), recusa(403));
  await assert.rejects(() => catalogo.detalhar(lados.A.ator, lados.A.empresa, "999999999999"), recusa(404));
});

test("PostgreSQL real: traco_app só lê o catálogo (INSERT, UPDATE e DELETE negados)", opcoes, async () => {
  for (const sql of [
    `INSERT INTO modelo_obra_versao (codigo, versao, titulo, tipologia, uf, porte_min_m2, data_base, origem, autorizacao_uso, conteudo_sha256)
     VALUES ('intruso-${run}', 1, 'x', 'x', 'MT', 0, '2026-01-01', 'x', 'x', '${"a".repeat(64)}')`,
    `UPDATE modelo_obra_versao SET estado = 'retirada', retirada_em = now() WHERE id = ${versaoId}`,
    `DELETE FROM modelo_obra_quantitativo WHERE versao_id = ${versaoId}`,
    `INSERT INTO modelo_obra_fator (versao_id, ordem, insumo, unidade, por_unidade, fator) VALUES (${versaoId}, 9, 'x', 'h', 'm²', 1)`,
    `DELETE FROM modelo_obra_versao WHERE id = ${versaoId}`,
  ]) {
    await assert.rejects(() => postgres.transaction((client) => client.query(sql)), (erro) => (erro as { code?: string }).code === "42501", sql);
  }
  const { rows: [linha] } = await dono.query("SELECT estado FROM modelo_obra_versao WHERE id = $1", [versaoId]);
  assert.equal(linha.estado, "publicada");
});

test("PostgreSQL real: obra privada de B não abre nem entra em orçamento de A; a comum entra para A e para C", opcoes, async () => {
  const { A, B, C } = lados;
  await assert.rejects(() => acervo.consultar(A.ator, A.empresa, { tipo: "referencia", id: B.obra }), recusa(404));
  await assert.rejects(() => criar(A, { referencias: [{ obra_id: B.obra, similaridade: "90" }] }),
    recusa(400, "Obra de referência não encontrada nesta empresa"));
  await assert.rejects(() => criar(A, { referencias_comuns: [{ modelo_versao_id: 999999999999, similaridade: "90" }] }),
    recusa(400, "Obra-modelo não encontrada no catálogo ou retirada"));

  const deA = await criar(A, {
    referencias: [{ obra_id: A.obra, similaridade: "80" }], referencias_comuns: [{ modelo_versao_id: Number(versaoId), similaridade: "95" }],
  }) as { ok: { id: string } };
  const fichaA = await ficha(A, deA.ok.id);
  assert.equal(fichaA.referencias.length, 1);
  assert.deepEqual(fichaA.referencias_comuns.map((r) => [r.modelo_versao_id, r.estado, r.similaridade]), [[Number(versaoId), "publicada", "0.9500"]]);
  await assert.rejects(() => ficha(B, deA.ok.id), recusa(404));

  const deC = await criar(C, { referencias_comuns: [{ modelo_versao_id: Number(versaoId), similaridade: "100" }] }) as { ok: { id: string } };
  assert.equal((await ficha(C, deC.ok.id)).referencias_comuns.length, 1);
  const { rows } = await dono.query("SELECT origem, obra_id, modelo_versao_id::text AS modelo FROM orcamento_referencia WHERE orcamento_id = $1 ORDER BY origem NULLS FIRST",
    [deA.ok.id]);
  assert.deepEqual(rows, [{ origem: null, obra_id: A.obra, modelo: null }, { origem: "comum", obra_id: null, modelo: versaoId }]);
});

test("PostgreSQL real: versão retirada some da listagem, segue legível por id e no orçamento salvo, e não entra em orçamento novo", opcoes, async () => {
  const { A, C } = lados;
  const salvo = await criar(A, { referencias_comuns: [{ modelo_versao_id: Number(versaoId), similaridade: "70" }] }) as { ok: { id: string } };
  const retirada = await comoDono((db) => retirar(db, versaoId, "teste de retirada"));
  assert.equal(retirada.jaRetirada, false);
  assert.deepEqual(await catalogo.listar(C.ator, C.empresa, { tipologia: TIPOLOGIA }), []);
  const detalhe = await catalogo.detalhar(C.ator, C.empresa, versaoId);
  assert.deepEqual([detalhe.estado, detalhe.motivo_retirada, detalhe.retirada_em !== null, detalhe.quantitativos.length],
    ["retirada", "teste de retirada", true, 2]);
  assert.deepEqual((await ficha(A, salvo.ok.id)).referencias_comuns.map((r) => [r.modelo_versao_id, r.estado]), [[Number(versaoId), "retirada"]]);
  await assert.rejects(() => criar(C, { referencias_comuns: [{ modelo_versao_id: Number(versaoId), similaridade: "70" }] }),
    recusa(400, "Obra-modelo não encontrada no catálogo ou retirada"));
  await assert.rejects(() => dono.query("UPDATE modelo_obra_versao SET titulo = 'outro' WHERE id = $1", [versaoId]),
    (erro) => (erro as { code?: string }).code === "23000", "nem o dono altera o conteúdo");
});

async function comoApp() {
  const cliente = new Client({
    ...credenciais, user: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
    password: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
  });
  await cliente.connect();
  await cliente.query("BEGIN");
  return { cliente, tx: new OrcamentosEscritaTx(cliente as unknown as PoolClient, lados.A.empresa, true, true, true) };
}

/** true se a promessa ainda não terminou depois de `ms`. */
const aindaEsperando = (promessa: Promise<unknown>, ms = 300) =>
  Promise.race([promessa.then(() => false, () => false), new Promise<boolean>((ok) => setTimeout(() => ok(true), ms))]);

test("PostgreSQL real: retirar espera o orçamento que já checou a versão, e o orçamento que checa depois não a aceita", opcoes, async () => {
  const modelo = lerObraModelo({
    ...JSON.parse(readFileSync("src/comandos/catalogo/modelo-ficticio.json", "utf8")), codigo: `galpao-trava-${run}`, tipologia: TIPOLOGIA,
  });
  const { id } = await comoDono((db) => publicar(db, modelo));

  const orcamento = await comoApp();
  try {
    assert.deepEqual(await orcamento.tx.modelosPublicados([Number(id)]), [Number(id)]);
    const retirada = comoDono((db) => retirar(db, id, "teste de trava"));
    assert.equal(await aindaEsperando(retirada), true, "a retirada espera o orçamento em curso");
    await orcamento.cliente.query("COMMIT");
    assert.equal((await retirada).jaRetirada, false);
  } finally {
    await orcamento.cliente.end();
  }

  const { id: outro } = await comoDono((db) => publicar(db, { ...modelo, codigo: `galpao-trava2-${run}` }));
  const curadoria = new Client(credenciais);
  await curadoria.connect();
  const depois = await comoApp();
  try {
    await curadoria.query("BEGIN");
    await retirar(curadoria as unknown as Cliente, outro, "teste de trava");
    const checagem = depois.tx.modelosPublicados([Number(outro)]);
    assert.equal(await aindaEsperando(checagem), true, "o orçamento espera a retirada em curso");
    await curadoria.query("COMMIT");
    assert.deepEqual(await checagem, [], "terminada a retirada, a versão não entra");
  } finally {
    await depois.cliente.query("ROLLBACK");
    await Promise.all([depois.cliente.end(), curadoria.end()]);
  }
});
