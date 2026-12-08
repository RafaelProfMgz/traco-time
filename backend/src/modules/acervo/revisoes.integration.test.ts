import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import { Pool } from "pg";
import { readConfig } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../empresa/application/empresa.service";
import { ErroAcesso } from "../empresa/domain/acesso";
import { AcessoPostgres } from "../empresa/infra/acesso-postgres";
import { PlanilhaRevisaoService } from "../exportacao/application/planilha-revisao.service";
import { csvDe } from "../exportacao/domain/exportacao";
import { planilhaDaRevisao } from "../exportacao/domain/planilha-revisao";
import { ExportacaoPostgres } from "../exportacao/infra/exportacao-postgres";
import { gerarXlsxDaRevisao } from "../exportacao/infra/xlsx";
import { OrcamentosService } from "./application/orcamentos.service";
import { EXPORTAR, RevisoesService, type PedidoDeRevisao } from "./application/revisoes.service";
import type { ItemNovo } from "./domain/orcamento";
import type { RevisaoOrcamento } from "./domain/revisao";
import { OrcamentosEscritaPostgres } from "./infra/orcamentos-escrita-postgres";
import { RevisoesPostgres } from "./infra/revisoes-postgres";

// Integração com um PostgreSQL descartável (migrações 0 a 9): o dono semeia empresas, usuários e uma origem revisada; o
// papel de runtime (traco_app, sem BYPASSRLS) cria o rascunho, emite e lê as revisões sob o RLS.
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

type Lado = { empresa: string; ator: Ator };
const lados = {} as Record<"A" | "B" | "leitorDeA", Lado>;
let postgres: PostgresService;
let orcamentos: OrcamentosService;
let revisoes: RevisoesService;
let planilhas: PlanilhaRevisaoService;
let orcamentoDeA = "";
let origemDeA = 0;

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function usuario(nome: string): Promise<Ator> {
  const uid = `revisao-${nome}-${run}`;
  const { id } = await um("INSERT INTO usuario (firebase_uid, email, nome) VALUES ($1, $2, $3) RETURNING id",
    [uid, `${uid}@example.test`, `Pessoa ${nome}`]);
  return { uid, usuario: { id, email: `${uid}@example.test`, nome: `Pessoa ${nome}` }, origem: {} };
}

async function semear(nome: "A" | "B"): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Revisões ${nome} ${run}`]);
  const ator = await usuario(nome);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = 'admin' AND empresa_id IS NULL",
    [empresa, ator.usuario.id]);
  return { empresa, ator };
}

/** Membro de A no grupo engenheiro: vê orçamentos e projetos, mas não preços nem exporta orçamento. */
async function leitorSemPreco(empresa: string): Promise<Lado> {
  const ator = await usuario("leitor");
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = 'engenheiro' AND empresa_id IS NULL",
    [empresa, ator.usuario.id]);
  return { empresa, ator };
}

async function origemRevisada(empresa: string) {
  const { id: obra } = await um<{ id: number }>("INSERT INTO obra (empresa_id, nome, tipologia) VALUES ($1, 'Obra Ref', 'galpão') RETURNING id", [empresa]);
  const { id: documento } = await um<{ id: number }>(`
    INSERT INTO documento (empresa_id, obra_id, nome_arquivo, s3_key, sha256, status)
    VALUES ($1, $2, 'planilha.xlsx', $3, $4, 'concluido') RETURNING id
  `, [empresa, obra, `fixture/${run}/${empresa}`, empresa.replaceAll("-", "").padEnd(64, "0")]);
  const { id } = await um(`
    INSERT INTO item_planilha (empresa_id, obra_id, documento_id, aba, linha, descricao, status)
    VALUES ($1, $2, $3, 'Orçamento', 7, 'Concreto', 'aprovado') RETURNING id::text AS id
  `, [empresa, obra, documento]);
  return Number(id);
}

const item = (descricao: string, unidade: string, quantidade: string, custo: string | null, origens: number[] = []): ItemNovo => ({
  descricao, unidade, quantidade, custo_unitario: custo, estatistica_quantidade: "mediana", estatistica_custo: custo === null ? null : "media",
  ajustado: false, n_obras: 2, origens,
});

async function criarOrcamento(lado: Lado, itens: ItemNovo[]) {
  const criado = await orcamentos.criar(lado.ator, lado.empresa, () => ({ ok: true, valor: {
    titulo: `Piso ${run}`, pedido_texto: "Piso de 1.000 m²", pedido_md: null, referencias: [], referencias_comuns: [], itens,
  } }));
  assert.ok("ok" in criado);
  return (criado.ok as { id: string }).id;
}

async function ficha(lado: Lado, id: string) {
  const lida = await orcamentos.editar(lado.ator, lado.empresa, () => ({ ok: true, valor: { id, dados: {} } }));
  assert.ok("ok" in lida);
  return lida.ok as { rascunho_versao: string; itens: { id: string; custo_unitario: string | null }[]; total: string | null };
}

const pedido = (campos: Partial<PedidoDeRevisao> = {}): PedidoDeRevisao => ({
  chave_idempotencia: randomUUID(), estado: "preliminar", escopo: "Piso", exclusoes: null, premissas: null, bdi_pct: "10.00",
  data_base: "2026-01-31", servicos: [], rascunho_versao: null, ...campos,
});

const emitir = (lado: Lado, id: string, dados: PedidoDeRevisao) =>
  revisoes.emitir(lado.ator, lado.empresa, () => ({ ok: true, valor: { id, dados } }));

async function obter(lado: Lado, id: string, numero: number) {
  const lida = await revisoes.obter(lado.ator, lado.empresa, () => ({ ok: true, valor: { id, numero } }));
  assert.ok("ok" in lida);
  return lida.ok;
}

const naoEncontrado = (erro: unknown) => erro instanceof ErroAcesso && erro.status === 404;

async function comoApp<T>(empresa: string, executar: (consulta: (sql: string, p?: unknown[]) => Promise<unknown>) => Promise<T>) {
  const cliente = await runtime.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT set_config('app.empresa_id', $1, true)", [empresa]);
    return await executar((sql, p) => cliente.query(sql, p));
  } finally {
    await cliente.query("ROLLBACK");
    cliente.release();
  }
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  const empresas = new EmpresaService(undefined as never, acesso);
  orcamentos = new OrcamentosService(new OrcamentosEscritaPostgres(acesso, empresas));
  revisoes = new RevisoesService(new RevisoesPostgres(acesso, empresas));
  planilhas = new PlanilhaRevisaoService(new ExportacaoPostgres(acesso, empresas), {
    revisaoParaPlanilha: async (ator, empresa, id, numero) => {
      const lida = await revisoes.obter(ator, empresa, () => ({ ok: true, valor: { id, numero } }), EXPORTAR);
      return (lida as { ok: RevisaoOrcamento }).ok;
    },
  }, gerarXlsxDaRevisao);
  lados.A = await semear("A");
  lados.B = await semear("B");
  lados.leitorDeA = await leitorSemPreco(lados.A.empresa);
  origemDeA = await origemRevisada(lados.A.empresa);
  orcamentoDeA = await criarOrcamento(lados.A, [
    item("Concreto de teste", "m³", "100", "300", [origemDeA]), item("Mão de obra de teste", "h", "50", "40"),
  ]);
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [[lados.A.empresa, lados.B.empresa]]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`revisao-%-${run}`]);
  await Promise.all([dono.end(), runtime.end()]);
  await postgres.onApplicationShutdown();
});

test("PostgreSQL real: A emite a revisão 1 do gabarito (32000.00 e 35200.00) com a origem copiada; a mesma chave não duplica", opcoes, async () => {
  const chave = randomUUID();
  const versao = (await ficha(lados.A, orcamentoDeA)).rascunho_versao;
  const emitida = await emitir(lados.A, orcamentoDeA, pedido({ chave_idempotencia: chave, rascunho_versao: versao }));
  assert.ok("criada" in emitida);
  const r = emitida.criada;
  assert.deepEqual([r.numero, r.estado, r.custo_direto, r.custo_direto_conhecido, r.bdi_pct, r.preco_final, r.data_base, r.rascunho_versao],
    [1, "preliminar", "32000.00", "32000.00", "10.00", "35200.00", "2026-01-31", versao]);
  assert.deepEqual(r.cobertura, { estado: "completo", itens_precificados: 2, itens_pendentes: 0 });
  assert.deepEqual(r.linhas.map((l) => [l.ordem, l.quantidade, l.preco_unitario, l.custo, l.fonte]),
    [[1, "100.0000", "300.0000", "30000.00", "historico"], [2, "50.0000", "40.0000", "2000.00", "historico"]]);
  assert.deepEqual(r.linhas[0].origem.itens_planilha.map((o) => [o.item_planilha_id, o.aba, o.linha]), [[String(origemDeA), "Orçamento", 7]]);
  assert.deepEqual(r.responsavel, { id: lados.A.ator.usuario.id, nome: "Pessoa A" });
  const repetida = await emitir(lados.A, orcamentoDeA, pedido({ chave_idempotencia: chave, estado: "aprovada" }));
  assert.ok("repetida" in repetida);
  assert.deepEqual(repetida.repetida, r);
  assert.deepEqual(await obter(lados.A, orcamentoDeA, 1), r);
  const { rows: [{ total }] } = await dono.query("SELECT count(*)::int AS total FROM revisao_orcamento WHERE orcamento_id = $1", [orcamentoDeA]);
  assert.equal(total, 1);
});

test("PostgreSQL real: rascunho editado depois da leitura dá 409; mudar o preço não altera a revisão já emitida", opcoes, async () => {
  const antes = await ficha(lados.A, orcamentoDeA);
  const hora = antes.itens[1].id;
  const editada = await orcamentos.editarItem(lados.A.ator, lados.A.empresa, () => ({ ok: true, valor: {
    id: orcamentoDeA, item: hora, dados: { custo_unitario: null },
  } }));
  assert.ok("ok" in editada);
  await assert.rejects(emitir(lados.A, orcamentoDeA, pedido({ rascunho_versao: antes.rascunho_versao })),
    (erro: unknown) => erro instanceof ErroAcesso && erro.status === 409);
  await dono.query("UPDATE orcamento_item SET custo_unitario = 999 WHERE orcamento_id = $1 AND descricao = 'Concreto de teste'", [orcamentoDeA]);
  const primeira = await obter(lados.A, orcamentoDeA, 1);
  assert.deepEqual([primeira.custo_direto, primeira.preco_final, primeira.linhas[0].preco_unitario, primeira.linhas[1].preco_unitario],
    ["32000.00", "35200.00", "300.0000", "40.0000"]);
  const segunda = await emitir(lados.A, orcamentoDeA, pedido({ rascunho_versao: (await ficha(lados.A, orcamentoDeA)).rascunho_versao }));
  assert.ok("criada" in segunda);
  assert.deepEqual([segunda.criada.numero, segunda.criada.cobertura.estado, segunda.criada.custo_direto,
    segunda.criada.custo_direto_conhecido, segunda.criada.preco_final], [2, "parcial", null, "99900.00", null]);
  assert.deepEqual(segunda.criada.pendencias, [{ tipo: "preco_ausente", mensagem: "Sem preço unitário: Mão de obra de teste", linha: 2 }]);
  const lista = await revisoes.listar(lados.A.ator, lados.A.empresa, () => ({ ok: true, valor: orcamentoDeA }));
  assert.ok("ok" in lista);
  assert.deepEqual(lista.ok.map((x) => [x.numero, x.cobertura.estado, x.n_pendencias]), [[2, "parcial", 1], [1, "completo", 0]]);
});

test("PostgreSQL real: B não lê, não lista e não emite revisão do orçamento de A; o RLS esconde e recusa a linha", opcoes, async () => {
  await assert.rejects(revisoes.obter(lados.B.ator, lados.B.empresa, () => ({ ok: true, valor: { id: orcamentoDeA, numero: 1 } })), naoEncontrado);
  await assert.rejects(revisoes.listar(lados.B.ator, lados.B.empresa, () => ({ ok: true, valor: orcamentoDeA })), naoEncontrado);
  await assert.rejects(emitir(lados.B, orcamentoDeA, pedido()), naoEncontrado);
  await assert.rejects(planilhas.gerar(lados.B.ator, lados.B.empresa, orcamentoDeA, 1, "csv"), naoEncontrado);
  await comoApp(lados.B.empresa, async (consulta) => {
    const { rows } = await consulta("SELECT id FROM revisao_orcamento WHERE orcamento_id = $1", [orcamentoDeA]) as { rows: unknown[] };
    assert.equal(rows.length, 0);
    const { rows: linhas } = await consulta("SELECT 1 FROM revisao_orcamento_linha WHERE empresa_id = $1", [lados.A.empresa]) as { rows: unknown[] };
    assert.equal(linhas.length, 0);
    await assert.rejects(consulta(`
      INSERT INTO revisao_orcamento (empresa_id, orcamento_id, numero, chave_idempotencia, estado, orcamento_codigo, titulo,
        responsavel_id, rascunho_versao, cobertura, itens_precificados, itens_pendentes)
      VALUES ($1, $2, 99, gen_random_uuid(), 'preliminar', 'X', 'X', $3, $4, 'sem_preco', 0, 0)
    `, [lados.A.empresa, orcamentoDeA, lados.B.ator.usuario.id, "0".repeat(64)]), /row-level security/);
  });
});

test("PostgreSQL real: traco_app não faz UPDATE nem DELETE em revisão; nem o dono altera ou acrescenta linhas depois", opcoes, async () => {
  for (const sql of [
    "UPDATE revisao_orcamento SET estado = 'aprovada' WHERE orcamento_id = $1",
    "DELETE FROM revisao_orcamento WHERE orcamento_id = $1",
    "UPDATE revisao_orcamento_linha SET custo = 0 WHERE empresa_id = (SELECT empresa_id FROM orcamento WHERE id = $1)",
    "DELETE FROM revisao_orcamento_linha WHERE empresa_id = (SELECT empresa_id FROM orcamento WHERE id = $1)",
    "UPDATE revisao_orcamento_servico SET codigo = 'X' WHERE empresa_id = (SELECT empresa_id FROM orcamento WHERE id = $1)",
  ]) {
    await comoApp(lados.A.empresa, (consulta) => assert.rejects(consulta(sql, [orcamentoDeA]), /permission denied/, sql));
  }
  await comoApp(lados.A.empresa, (consulta) => assert.rejects(consulta(`
    INSERT INTO revisao_orcamento_linha (empresa_id, revisao_id, ordem, descricao, unidade, quantidade, origem)
    SELECT empresa_id, id, 50, 'Tardia', 'un', 1, '{}'::jsonb FROM revisao_orcamento WHERE orcamento_id = $1 AND numero = 1
  `, [orcamentoDeA]), /imutável/));
  await assert.rejects(dono.query("UPDATE revisao_orcamento SET estado = 'aprovada' WHERE orcamento_id = $1", [orcamentoDeA]), /imutável/);
  await assert.rejects(dono.query("UPDATE revisao_orcamento_linha SET custo = 0 WHERE revisao_id IN (SELECT id FROM revisao_orcamento WHERE orcamento_id = $1)",
    [orcamentoDeA]), /imutável/);
  await assert.rejects(dono.query("TRUNCATE revisao_orcamento_linha"), /imutável/);
});

test("PostgreSQL real: excluir o orçamento não apaga a revisão emitida", opcoes, async () => {
  const parametros = [lados.A.empresa, orcamentoDeA];
  const cliente = await dono.connect();
  try {
    await cliente.query("BEGIN");
    // Retira os itens editáveis para isolar a chave estrangeira da revisão.
    await cliente.query(`
      DELETE FROM orcamento_item_origem
      WHERE empresa_id = $1 AND orcamento_item_id IN (
        SELECT id FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2
      )
    `, parametros);
    await cliente.query("DELETE FROM orcamento_item WHERE empresa_id = $1 AND orcamento_id = $2", parametros);
    await assert.rejects(cliente.query("DELETE FROM orcamento WHERE empresa_id = $1 AND id = $2", parametros), {
      code: "23503",
      constraint: "fk_revisao_orcamento_orcamento_mesma_empresa",
    });
  } finally {
    await cliente.query("ROLLBACK");
    cliente.release();
  }
  const revisao = await obter(lados.A, orcamentoDeA, 1);
  assert.equal(revisao.numero, 1);
  assert.equal(revisao.custo_direto, "32000.00");
});

test("PostgreSQL real: a planilha da revisão bate com a revisão gravada; sem preco:ver sai sem valores e com quantidades", opcoes, async () => {
  const revisao = await obter(lados.A, orcamentoDeA, 1);
  const csv = await planilhas.gerar(lados.A.ator, lados.A.empresa, orcamentoDeA, 1, "csv");
  assert.equal(csv.tipo, "text/csv; charset=utf-8");
  assert.match(csv.nome, /^ORC-\d{4}-\d{4}-revisao-1\.csv$/);
  assert.equal(csv.corpo.toString("utf8"), csvDe(planilhaDaRevisao(revisao)).toString("utf8"));
  const texto = csv.corpo.toString("utf8");
  for (const l of revisao.linhas) assert.ok(texto.includes(`\r\n${l.ordem};${l.descricao};${l.unidade};${l.quantidade};${l.preco_unitario};${l.custo};`));
  assert.ok(texto.includes("\r\nCusto direto;32000.00\r\n") && texto.includes("\r\nPreço final;35200.00\r\n"));
  const xlsx = await planilhas.gerar(lados.A.ator, lados.A.empresa, orcamentoDeA, 2, "xlsx");
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(xlsx.corpo as unknown as ArrayBuffer);
  const celulas = livro.getWorksheet("Revisão")!.getSheetValues().slice(1).map((linha) => (linha as unknown[] | undefined ?? []).slice(1));
  const rotulo = (r: string) => celulas.find((c) => c[0] === r);
  assert.deepEqual(rotulo("Custo direto conhecido"), ["Custo direto conhecido", "99900.00"]);
  assert.deepEqual(rotulo("Custo direto"), ["Custo direto", "", "em aberto: cobertura incompleta"]);
  assert.ok(celulas.some((c) => c[0] === "preco_ausente" && c[2] === "linha 2"));
  await assert.rejects(planilhas.gerar(lados.leitorDeA.ator, lados.leitorDeA.empresa, orcamentoDeA, 1, "csv"),
    (erro: unknown) => erro instanceof ErroAcesso && erro.status === 403);
  const lida = await obter(lados.leitorDeA, orcamentoDeA, 1);
  assert.deepEqual([lida.custo_direto, lida.preco_final, lida.linhas[0].preco_unitario, lida.linhas[0].quantidade, lida.pode_ver_precos],
    [null, null, null, "100.0000", false]);
  const semPreco = csvDe(planilhaDaRevisao(lida)).toString("utf8");
  assert.ok(!semPreco.includes("32000.00") && !semPreco.includes("300.0000"));
  assert.ok(semPreco.includes("\r\n1;Concreto de teste;m³;100.0000;;;historico;"));
});

test("PostgreSQL real: orçamento sem revisão abre como antes e lista vazia", opcoes, async () => {
  const antigo = await criarOrcamento(lados.A, [item("Aço", "kg", "10", null)]);
  const aberto = await ficha(lados.A, antigo);
  assert.deepEqual([aberto.total, aberto.itens.length], [null, 1]);
  assert.match(aberto.rascunho_versao, /^[0-9a-f]{64}$/);
  const lista = await revisoes.listar(lados.A.ator, lados.A.empresa, () => ({ ok: true, valor: antigo }));
  assert.deepEqual(lista, { ok: [] });
  await assert.rejects(revisoes.obter(lados.A.ator, lados.A.empresa, () => ({ ok: true, valor: { id: antigo, numero: 1 } })), naoEncontrado);
});
