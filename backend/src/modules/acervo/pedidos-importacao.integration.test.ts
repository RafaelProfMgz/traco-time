import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import type { ArmazenamentoPrivado } from "../arquivos/arquivos.module";
import { EmpresaService, type Ator } from "../empresa/application/empresa.service";
import { ErroAcesso } from "../empresa/domain/acesso";
import { AcessoPostgres } from "../empresa/infra/acesso-postgres";
import { RegistrosPlanejamentoPostgres } from "../planejamento/infra/registros-planejamento-postgres";
import { ImportacaoObrasService } from "./application/importacao-obras.service";
import { OrcamentosService } from "./application/orcamentos.service";
import type { PedidoImportacaoObra } from "./domain/importacao-obra";
import { ImportacaoObrasPostgres } from "./infra/importacao-obras-postgres";
import { lerPlanilha } from "./infra/importacao/leitor-planilha";
import { OrcamentosEscritaPostgres } from "./infra/orcamentos-escrita-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 9c): o dono semeia empresas, usuários e o pedido gravado de cada
// empresa; o papel de runtime (traco_app, sem BYPASSRLS) lê pedidos, vincula orçamentos e importa obras sob o RLS.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra um PostgreSQL descartável" };
const porta = process.env.TRACO_POSTGRES_PORT ?? "5432";
const run = randomUUID().replaceAll("-", "").slice(0, 12);
const credenciais = {
  host, port: Number(porta), database: process.env.TRACO_POSTGRES_DB ?? "traco",
  user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
};
const app = {
  ...credenciais, user: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
  password: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
};
const dono = new Pool(credenciais);
const runtime = new Pool(app);
const config = host ? readConfig({
  APP_ENV: "local", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099",
  DB_HOST: host, DB_PORT: porta, DB_NAME: credenciais.database, DB_USER: credenciais.user, DB_APP_USER: app.user,
  DB_APP_PASSWORD: app.password,
}) : undefined;

type Lado = { empresa: string; ator: Ator; registro: string; geracao: string };
const lados = {} as Record<"A" | "B", Lado>;
let postgres: PostgresService;
let orcamentos: OrcamentosService;
let registros: RegistrosPlanejamentoPostgres;
let importacao: ImportacaoObrasService;

class ArmazenamentoEmMemoria implements ArmazenamentoPrivado {
  readonly objetos = new Map<string, Buffer>();
  async tamanho(chave: string) { return this.objetos.get(chave)?.length ?? null; }
  async urlParaObjetoVerificado(chave: string) { return `memoria://${chave}`; }
  async lerObjetoLimitado(chave: string, limite: number) {
    const conteudo = this.objetos.get(chave);
    return conteudo && conteudo.length <= limite ? conteudo : null;
  }
}
const armazenamento = new ArmazenamentoEmMemoria();

const hex = (texto: string) => createHash("sha256").update(texto).digest("hex");

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function semear(nome: "A" | "B"): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Lote 7 ${nome} ${run}`]);
  const uid = `lote7-${nome}-${run}`;
  const { id } = await um("INSERT INTO usuario (firebase_uid, email, nome) VALUES ($1, $2, $3) RETURNING id",
    [uid, `${uid}@example.test`, `Pessoa ${nome}`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = 'admin' AND empresa_id IS NULL",
    [empresa, id]);
  const registro = hex(`pedido-${nome}-${run}`);
  const geracao = hex(`geracao-${nome}-${run}`);
  await dono.query("INSERT INTO planejamento_pedido (empresa_id, registro_id, usuario_id, dados) VALUES ($1, $2, $3, $4::jsonb)",
    [empresa, registro, id, JSON.stringify({ registro_id: registro, revisao_id: hex(`revisao-${nome}`), campos: {} })]);
  await dono.query("INSERT INTO planejamento_geracao (empresa_id, pedido_registro_id, geracao_id, dados) VALUES ($1, $2, $3, $4::jsonb)",
    [empresa, registro, geracao, JSON.stringify({ geracao_id: geracao, data_base: "2026-01-31", servicos: [], pode_ver_precos: false })]);
  return { empresa, registro, geracao, ator: { uid, usuario: { id, email: `${uid}@example.test`, nome: `Pessoa ${nome}` }, origem: {} } };
}

const criarOrcamento = (lado: Lado, registro: string, geracao?: string) =>
  orcamentos.criar(lado.ator, lado.empresa, () => ({ ok: true, valor: {
    titulo: `Pedido ${run}`, pedido_texto: "Piso de teste", pedido_md: null, referencias: [], referencias_comuns: [], itens: [],
    pedido_registro_id: registro, ...(geracao && { geracao_id: geracao }),
  } }));

const comStatus = (status: number) => (erro: unknown) => erro instanceof ErroAcesso && erro.status === status;

async function comoApp<T>(empresa: string, executar: (consulta: (sql: string, p?: unknown[]) => Promise<{ rows: T[] }>) => Promise<void>) {
  const cliente = await runtime.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT set_config('app.empresa_id', $1, true)", [empresa]);
    await executar((sql, p) => cliente.query(sql, p) as never);
  } finally {
    await cliente.query("ROLLBACK");
    cliente.release();
  }
}

const CSV = Buffer.from("Descrição;Unidade;Quantidade\nConcreto de teste;m³;10\nAço de teste;kg;50\n", "utf8");

function enviar(empresa: string, conteudo: Buffer, nome: string) {
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  armazenamento.objetos.set(`empresas/${empresa}/importacoes-obra/${sha256}.csv`, conteudo);
  return { nome_arquivo: nome, sha256, tamanho_bytes: conteudo.length };
}

const pedidoDeImportacao = (empresa: string): PedidoImportacaoObra => ({
  nome: `Obra importada ${run}`, tipologia: "galpão", status: "concluida",
  arquivos: [{ ...enviar(empresa, CSV, "quantitativos.csv"), ignorar_linhas_com_erro: true }],
});

async function contagens(empresa: string, chave: string) {
  return um<{ obras: number; documentos: number; itens: number }>(`
    SELECT count(DISTINCT o.id)::int AS obras, count(DISTINCT d.id)::int AS documentos, count(i.id)::int AS itens
    FROM obra o
    LEFT JOIN documento d ON d.empresa_id = o.empresa_id AND d.obra_id = o.id
    LEFT JOIN item_planilha i ON i.empresa_id = d.empresa_id AND i.documento_id = d.id
    WHERE o.empresa_id = $1 AND o.importacao_chave = $2
  `, [empresa, chave]);
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  const empresas = new EmpresaService(undefined as never, acesso);
  orcamentos = new OrcamentosService(new OrcamentosEscritaPostgres(acesso, empresas));
  registros = new RegistrosPlanejamentoPostgres(acesso, empresas);
  importacao = new ImportacaoObrasService(new ImportacaoObrasPostgres(acesso, empresas), armazenamento, lerPlanilha);
  lados.A = await semear("A");
  lados.B = await semear("B");
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [[lados.A.empresa, lados.B.empresa]]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`lote7-%-${run}`]);
  await Promise.all([dono.end(), runtime.end()]);
  await postgres.onApplicationShutdown();
});

test("PostgreSQL real: A lê o próprio pedido e a geração; o pedido e a geração de B não aparecem para A", opcoes, async () => {
  const acessoA = { empresa: lados.A.empresa, permissoes: [] };
  assert.equal((await registros.pedido(lados.A.ator, acessoA, lados.A.registro))?.registro_id, lados.A.registro);
  assert.equal((await registros.geracao(lados.A.ator, acessoA, lados.A.registro, lados.A.geracao))?.geracao_id, lados.A.geracao);
  assert.equal(await registros.pedido(lados.A.ator, acessoA, lados.B.registro), undefined);
  assert.equal(await registros.geracao(lados.A.ator, acessoA, lados.B.registro, lados.B.geracao), undefined);
  await assert.rejects(registros.pedido(lados.A.ator, { empresa: lados.B.empresa, permissoes: [] }, lados.B.registro), ErroAcesso);
});

test("PostgreSQL real: sob o RLS, traco_app na empresa A não vê nem grava pedido, geração ou vínculo de B", opcoes, async () => {
  await comoApp<{ n: number }>(lados.A.empresa, async (consulta) => {
    const vistos = await consulta(`
      SELECT (SELECT count(*) FROM planejamento_pedido WHERE registro_id = $1)::int
           + (SELECT count(*) FROM planejamento_geracao WHERE pedido_registro_id = $1)::int AS n
    `, [lados.B.registro]);
    assert.equal(vistos.rows[0].n, 0);
    await assert.rejects(consulta("INSERT INTO planejamento_pedido (empresa_id, registro_id, usuario_id, dados) VALUES ($1, $2, $3, '{}')",
      [lados.B.empresa, hex(`intruso-${run}`), lados.A.ator.usuario.id]), /row-level security/);
  });
});

test("PostgreSQL real: A vincula o orçamento ao próprio pedido; o pedido ou a geração de B dá 404 e nada é gravado", opcoes, async () => {
  const criado = await criarOrcamento(lados.A, lados.A.registro, lados.A.geracao);
  assert.ok("ok" in criado);
  const { id } = criado.ok as { id: string };
  const vinculo = await um<{ pedido_registro_id: string; geracao_id: string }>(
    "SELECT pedido_registro_id, geracao_id FROM orcamento_planejamento WHERE empresa_id = $1 AND orcamento_id = $2", [lados.A.empresa, id]);
  assert.deepEqual([vinculo.pedido_registro_id, vinculo.geracao_id], [lados.A.registro, lados.A.geracao]);

  const antes = await um<{ n: number }>("SELECT count(*)::int AS n FROM orcamento WHERE empresa_id = $1", [lados.A.empresa]);
  await assert.rejects(criarOrcamento(lados.A, lados.B.registro), comStatus(404));
  await assert.rejects(criarOrcamento(lados.A, lados.A.registro, lados.B.geracao), comStatus(404));
  const depois = await um<{ n: number }>("SELECT count(*)::int AS n FROM orcamento WHERE empresa_id = $1", [lados.A.empresa]);
  assert.equal(depois.n, antes.n);
});

test("PostgreSQL real: importar o mesmo lote duas vezes (em sequência e em paralelo) não duplica obra, documento nem item", opcoes, async () => {
  const pedido = pedidoDeImportacao(lados.A.empresa);
  const chave = hex(pedido.arquivos.map(({ sha256 }) => sha256).sort().join(","));
  const primeira = await importacao.aprovar(lados.A.ator, lados.A.empresa, pedido);
  assert.equal(primeira.reaproveitada, false);
  assert.equal(primeira.arquivos.length, 1);
  assert.equal(primeira.arquivos[0].aprovadas, 2);
  const depoisDaPrimeira = await contagens(lados.A.empresa, chave);
  assert.deepEqual(depoisDaPrimeira, { obras: 1, documentos: 1, itens: 2 });

  const segunda = await importacao.aprovar(lados.A.ator, lados.A.empresa, pedido);
  assert.deepEqual([segunda.obra_id, segunda.reaproveitada], [primeira.obra_id, true]);
  assert.deepEqual(segunda.arquivos.map(({ documento_id, aprovadas }) => [documento_id, aprovadas]),
    primeira.arquivos.map(({ documento_id, aprovadas }) => [documento_id, aprovadas]));
  const paralelas = await Promise.all([1, 2].map(() => importacao.aprovar(lados.A.ator, lados.A.empresa, pedido)));
  assert.deepEqual(paralelas.map(({ obra_id }) => obra_id), [primeira.obra_id, primeira.obra_id]);
  assert.deepEqual(await contagens(lados.A.empresa, chave), depoisDaPrimeira);
});

test("PostgreSQL real: B não encontra a importação de A; o mesmo arquivo em B cria uma obra só de B", opcoes, async () => {
  const pedidoA = pedidoDeImportacao(lados.A.empresa);
  const chave = hex(pedidoA.arquivos.map(({ sha256 }) => sha256).sort().join(","));
  const deA = await importacao.aprovar(lados.A.ator, lados.A.empresa, pedidoA);
  await comoApp<{ n: number }>(lados.B.empresa, async (consulta) => {
    const vistos = await consulta(`
      SELECT (SELECT count(*) FROM obra WHERE importacao_chave = $1 OR id = $2)::int
           + (SELECT count(*) FROM documento WHERE obra_id = $2)::int AS n
    `, [chave, deA.obra_id]);
    assert.equal(vistos.rows[0].n, 0);
  });
  await assert.rejects(importacao.aprovar(lados.B.ator, lados.A.empresa, pedidoA), ErroAcesso);

  const deB = await importacao.aprovar(lados.B.ator, lados.B.empresa, pedidoDeImportacao(lados.B.empresa));
  assert.equal(deB.reaproveitada, false);
  assert.notEqual(deB.obra_id, deA.obra_id);
  assert.deepEqual(await contagens(lados.B.empresa, chave), { obras: 1, documentos: 1, itens: 2 });
  assert.deepEqual(await contagens(lados.A.empresa, chave), { obras: 1, documentos: 1, itens: 2 });
});
