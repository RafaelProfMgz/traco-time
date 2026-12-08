import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../empresa/application/empresa.service";
import { ErroAcesso } from "../empresa/domain/acesso";
import { AcessoPostgres } from "../empresa/infra/acesso-postgres";
import { OrcamentosService } from "./application/orcamentos.service";
import { PoliticaPrecoService } from "./application/politica-preco.service";
import { PrecoPorLinhaService } from "./application/preco-por-linha.service";
import { RevisoesService } from "./application/revisoes.service";
import { OrcamentosEscritaPostgres } from "./infra/orcamentos-escrita-postgres";
import { OrcamentosPostgres } from "./infra/orcamentos-postgres";
import { PoliticaPrecoPostgres } from "./infra/politica-preco-postgres";
import { PrecoPorLinhaPostgres } from "./infra/preco-por-linha-postgres";
import { RevisoesPostgres } from "./infra/revisoes-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 9e): o dono semeia duas empresas com os mesmos códigos; o papel de
// runtime (traco_app, sem BYPASSRLS) lê e grava a política de preço sob o RLS da empresa ativa.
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

type Lado = { empresa: string; admin: Ator; comercial: Ator; fornecedores: [string, string] };
const lados = {} as Record<"A" | "B", Lado>;
let postgres: PostgresService;
let politicas: PoliticaPrecoService;
let precos: PrecoPorLinhaService;
let orcamentos: OrcamentosService;
let revisoes: RevisoesService;

const hex = (texto: string) => createHash("sha256").update(texto).digest("hex");

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function usuario(empresa: string, nome: string, grupo: string): Promise<Ator> {
  const uid = `politica-${nome}-${run}`;
  const { id } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id", [uid, `${uid}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = $3 AND empresa_id IS NULL",
    [empresa, id, grupo]);
  return { uid, usuario: { id, email: `${uid}@example.test`, nome: null }, origem: {} };
}

/** Dois fornecedores com preço vigente para o mesmo insumo: sem preferido, empatam. */
async function semear(nome: "A" | "B", precos: [string, string]): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Política ${nome} ${run}`]);
  const admin = await usuario(empresa, `${nome}-admin`, "admin");
  const comercial = await usuario(empresa, `${nome}-comercial`, "comercial");
  const { id: insumo } = await um(`
    INSERT INTO insumo (empresa_id, codigo, descricao, unidade, categoria) VALUES ($1, 'CON-01', 'Concreto de teste', 'm³', 'material')
    RETURNING id
  `, [empresa]);
  const fornecedores: string[] = [];
  for (const [indice, preco] of precos.entries()) {
    const { id } = await um("INSERT INTO fornecedor (empresa_id, razao_social) VALUES ($1, $2) RETURNING id",
      [empresa, `Fornecedor ${nome}${indice + 1} ${run}`]);
    await dono.query("INSERT INTO insumo_fornecedor (empresa_id, insumo_id, fornecedor_id, preco, vigente_desde) VALUES ($1, $2, $3, $4, '2026-01-02')",
      [empresa, insumo, id, preco]);
    fornecedores.push(id);
  }
  return { empresa, admin, comercial, fornecedores: fornecedores as [string, string] };
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  const empresas = new EmpresaService(undefined as never, acesso);
  const semSinapi = async () => assert.fail("a referência SINAPI não deve ser consultada sem UF e regime");
  politicas = new PoliticaPrecoService(new PoliticaPrecoPostgres(acesso, empresas));
  precos = new PrecoPorLinhaService(new PrecoPorLinhaPostgres(acesso, empresas), { consultarCodigos: semSinapi, abrirComposicao: semSinapi });
  orcamentos = new OrcamentosService(new OrcamentosEscritaPostgres(acesso, empresas));
  revisoes = new RevisoesService(new RevisoesPostgres(acesso, empresas));
  lados.A = await semear("A", ["310.00", "320.00"]);
  lados.B = await semear("B", ["777.00", "778.00"]);
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [[lados.A.empresa, lados.B.empresa]]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`politica-%-${run}`]);
  await dono.end();
  await runtime.end();
  await postgres.onApplicationShutdown();
});

const linha = { codigo: "CON-01", descricao: "Concreto de teste", unidade: "m³" };
const resolver = (lado: Lado) => precos.resolver(lado.admin, lado.empresa, { data_base: "2026-01-31", linhas: [linha] });
const comStatus = (status: number) => (erro: unknown) => erro instanceof ErroAcesso && erro.status === status;

async function comoApp<T>(empresa: string, executar: (cliente: import("pg").PoolClient) => Promise<T>) {
  const cliente = await runtime.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT set_config('app.empresa_id', $1, true)", [empresa]);
    return await executar(cliente);
  } finally {
    await cliente.query("ROLLBACK");
    cliente.release();
  }
}

test("sem política salva vale a ordem atual: tabela própria e fornecedor, com os dois fornecedores empatados", opcoes, async () => {
  const politica = await politicas.obter(lados.A.comercial, lados.A.empresa);
  assert.deepEqual(politica, { fontes: ["tabela_propria", "fornecedor"], fornecedor_preferido: null, padrao: true, atualizada_em: null });
  const resultado = await resolver(lados.A);
  assert.deepEqual(resultado.fontes, ["tabela_propria", "fornecedor"]);
  assert.equal(resultado.linhas[0].situacao, "revisao");
});

test("A grava ordem e preferido; o resolvedor de A os aplica, com aviso da cotação externa; B segue no padrão", opcoes, async () => {
  const [, preferido] = lados.A.fornecedores;
  const gravada = await politicas.gravar(lados.A.admin, lados.A.empresa,
    { fontes: ["cotacao_externa", "fornecedor", "sinapi"], fornecedor_preferido_id: preferido });
  assert.ok("politica" in gravada);
  assert.deepEqual([gravada.politica.fontes, gravada.politica.fornecedor_preferido?.id, gravada.politica.padrao],
    [["cotacao_externa", "fornecedor", "sinapi"], preferido, false]);
  const [doA] = (await resolver(lados.A)).linhas;
  assert.deepEqual([doA.situacao, doA.fonte, doA.fornecedor_id, doA.preco_unitario], ["precificado", "fornecedor", preferido, "320.0000"]);
  assert.match(doA.avisos[0], /^cotação externa: /);
  assert.equal((await politicas.obter(lados.B.admin, lados.B.empresa)).padrao, true);
  assert.equal((await resolver(lados.B)).linhas[0].situacao, "revisao");
});

test("A não usa fornecedor de B; sem empresa:editar não grava; o orçamento mostra a política da empresa", opcoes, async () => {
  const deB = await politicas.gravar(lados.A.admin, lados.A.empresa, { fontes: ["fornecedor"], fornecedor_preferido_id: lados.B.fornecedores[0] });
  assert.deepEqual(deB, { invalido: "fornecedor preferido não encontrado nesta empresa" });
  await assert.rejects(politicas.gravar(lados.A.comercial, lados.A.empresa, { fontes: ["sinapi"], fornecedor_preferido_id: null }), comStatus(403));
  await assert.rejects(politicas.obter(lados.A.admin, lados.B.empresa), comStatus(403));
  const criado = await orcamentos.criar(lados.A.admin, lados.A.empresa, () => ({ ok: true, valor: {
    titulo: `Política ${run}`, pedido_texto: "Piso de teste", pedido_md: null, referencias: [], referencias_comuns: [],
    itens: [{ descricao: "Concreto", unidade: "m³", quantidade: "1", custo_unitario: null, estatistica_quantidade: "media",
      estatistica_custo: null, ajustado: false, n_obras: 1, origens: [] }],
  } }));
  assert.ok("ok" in criado);
  const { id } = criado.ok as { id: string };
  const ficha = await comoApp(lados.A.empresa, (cliente) => new OrcamentosPostgres(cliente, lados.A.empresa, true, true, true).detalhar(id));
  assert.deepEqual(ficha.politica_preco.fontes, ["cotacao_externa", "fornecedor", "sinapi"]);
  assert.equal(ficha.politica_preco.fornecedor_preferido?.id, lados.A.fornecedores[1]);
  const semFornecedores = await comoApp(lados.A.empresa, (cliente) => new OrcamentosPostgres(cliente, lados.A.empresa, true, true, false).detalhar(id));
  assert.deepEqual(semFornecedores.politica_preco.fornecedor_preferido, { ...ficha.politica_preco.fornecedor_preferido, razao_social: null });
});

test("RLS: sob a empresa B o papel do app não lê, não altera e não cria a política de A; sem DELETE", opcoes, async () => {
  await politicas.gravar(lados.B.admin, lados.B.empresa, { fontes: ["tabela_propria"], fornecedor_preferido_id: null });
  await comoApp(lados.B.empresa, async (cliente) => {
    const { rows } = await cliente.query<{ empresa_id: string }>("SELECT empresa_id FROM politica_preco");
    assert.deepEqual(rows.map((r) => r.empresa_id), [lados.B.empresa]);
    const alterada = await cliente.query("UPDATE politica_preco SET fontes = ARRAY['sinapi']::varchar(20)[] WHERE empresa_id = $1",
      [lados.A.empresa]);
    assert.equal(alterada.rowCount, 0);
    await cliente.query("SAVEPOINT s");
    await assert.rejects(cliente.query(
      "INSERT INTO politica_preco (empresa_id, fontes, atualizada_por) VALUES ($1, ARRAY['sinapi']::varchar(20)[], $2)",
      [lados.A.empresa, lados.B.admin.usuario.id]), /row-level security/);
    await cliente.query("ROLLBACK TO SAVEPOINT s");
    await assert.rejects(cliente.query("DELETE FROM politica_preco WHERE empresa_id = $1", [lados.B.empresa]), /permission denied/);
  });
  const { rows: [doA] } = await dono.query<{ fontes: string[] }>("SELECT fontes::text[] AS fontes FROM politica_preco WHERE empresa_id = $1",
    [lados.A.empresa]);
  assert.deepEqual(doA.fontes, ["cotacao_externa", "fornecedor", "sinapi"]);
});

test("revisão emitida: a linha calculada leva a vigência da fonte escolhida, também quando a origem gravada não a trouxe", opcoes, async () => {
  const lado = lados.A;
  const registro = hex(`pedido-politica-${run}`);
  const geracao = hex(`geracao-politica-${run}`);
  const insumo = {
    tipo: "material", codigo: "CON-01", descricao: "Concreto de teste", unidade: "m³", quantidade: "10.0000", entra_no_custo: true,
    preco_unitario: "320.0000", custo: "3200.00", fonte: "fornecedor", vigencia: "2026-01-02",
  };
  await dono.query("INSERT INTO planejamento_pedido (empresa_id, registro_id, usuario_id, dados) VALUES ($1, $2, $3, $4::jsonb)",
    [lado.empresa, registro, lado.admin.usuario.id, JSON.stringify({ registro_id: registro, revisao_id: hex("revisao-politica"), campos: {} })]);
  await dono.query("INSERT INTO planejamento_geracao (empresa_id, pedido_registro_id, geracao_id, dados) VALUES ($1, $2, $3, $4::jsonb)",
    [lado.empresa, registro, geracao, JSON.stringify({ geracao_id: geracao, data_base: "2026-01-31", pode_ver_precos: false, servicos: [{
      codigo: "PISO", pendencias: [], quantidade_adotada: "10.0000", origem: { descricao: "Piso" }, preco_composicao: null, insumos: [insumo],
    }] })]);
  const emitirDe = async (ajustar?: string) => {
    const criado = await orcamentos.criar(lado.admin, lado.empresa, () => ({ ok: true, valor: {
      titulo: `Vigência ${run}`, pedido_texto: "Piso de teste", pedido_md: null, referencias: [], referencias_comuns: [], itens: [],
      pedido_registro_id: registro, geracao_id: geracao,
    } }));
    assert.ok("ok" in criado);
    const { id } = criado.ok as { id: string };
    if (ajustar) await dono.query(ajustar, [lado.empresa, id]);
    const emitida = await revisoes.emitir(lado.admin, lado.empresa, () => ({ ok: true, valor: { id, dados: {
      chave_idempotencia: randomUUID(), estado: "preliminar", escopo: null, exclusoes: null, premissas: null, bdi_pct: null,
      data_base: null, rascunho_versao: null,
    } } }));
    assert.ok("criada" in emitida);
    return emitida.criada.linhas.map((l) => [l.fonte, l.vigencia, l.origem.planejamento?.vigencia]);
  };
  assert.deepEqual(await emitirDe(), [["fornecedor", "2026-01-02", "2026-01-02"]]);
  assert.deepEqual(await emitirDe(`UPDATE orcamento_item SET planejamento = planejamento - 'vigencia'
    WHERE empresa_id = $1 AND orcamento_id = $2`), [["fornecedor", "2026-01-02", "2026-01-02"]]);
});
