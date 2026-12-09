import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../../infra/config/config";
import { PostgresService } from "../../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { RevisaoLoteService } from "../application/revisao-lote.service";
import { RevisaoLotePostgres } from "./revisao-lote-postgres";

// Integração com o PostgreSQL do Compose (migrações aplicadas): o dono semeia, o papel de runtime (sujeito ao RLS) revisa.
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

type Lado = { empresa: string; ator: Ator; documento: number; obra: number };
const lados = {} as Record<"A" | "B", Lado>;
let superado: Lado;
let comercial: Ator;
let postgres: PostgresService;
let servico: RevisaoLoteService;

async function um<T = { id: string }>(sql: string, parametros: unknown[]) {
  return (await dono.query(sql, parametros)).rows[0] as T;
}

async function usuario(empresa: string, nome: string, grupo: string): Promise<Ator> {
  const { id } = await um("INSERT INTO usuario (firebase_uid, email) VALUES ($1, $2) RETURNING id",
    [`lote-${nome}-${run}`, `lote-${nome}-${run}@example.test`]);
  await dono.query("INSERT INTO membro (empresa_id, usuario_id, grupo_id) SELECT $1, $2, id FROM grupo WHERE codigo = $3 AND empresa_id IS NULL",
    [empresa, id, grupo]);
  return { uid: `lote-${nome}-${run}`, usuario: { id, email: `lote-${nome}-${run}@example.test`, nome: null }, origem: {} };
}

async function semear(nome: "A" | "B"): Promise<Lado> {
  const { id: empresa } = await um("INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id",
    [`Lote ${nome} ${run}`]);
  const ator = await usuario(empresa, nome, "engenheiro");
  const { id: obra } = await um<{ id: number }>("INSERT INTO obra (empresa_id, nome, tipologia) VALUES ($1, 'Obra', 'Galpão') RETURNING id", [empresa]);
  const { id: documento } = await um<{ id: number }>(`
    INSERT INTO documento (empresa_id, obra_id, nome_arquivo, s3_key, sha256, status)
    VALUES ($1, $2, $3, $4, $5, 'concluido') RETURNING id
  `, [empresa, obra, `Lote ${nome}.xlsx`, `lote/${run}/${nome}`, `${run}${nome}`.padEnd(64, "0")]);
  return { empresa, ator, documento, obra };
}

async function item(lado: Lado, aba: string, linha: number, campos: Record<string, unknown> = {}) {
  const dados = { descricao: `Item ${linha}`, unidade: "m³", quantidade: 10, custo_unitario: 100, status: "pendente", ...campos };
  const nomes = Object.keys(dados);
  await dono.query(
    `INSERT INTO item_planilha (empresa_id, obra_id, documento_id, aba, linha, ${nomes.join(", ")})
     VALUES ($1, $2, $3, $4, $5, ${nomes.map((_, i) => `$${i + 6}`).join(", ")})`,
    [lado.empresa, lado.obra, lado.documento, aba, linha, ...Object.values(dados)]);
}

async function preco(lado: Lado, aba: string, linha: number, campos: Record<string, unknown> = {}) {
  const dados = {
    categoria: "material", descricao: `Preço ${linha}`, descricao_normalizada: `preco ${linha}`, unidade: "kg",
    preco_unitario: 7.2, status: "pendente", ...campos,
  };
  const nomes = Object.keys(dados);
  await dono.query(
    `INSERT INTO custo_insumo_referencia (empresa_id, documento_id, aba, linha, ${nomes.join(", ")})
     VALUES ($1, $2, $3, $4, ${nomes.map((_, i) => `$${i + 5}`).join(", ")})`,
    [lado.empresa, lado.documento, aba, linha, ...Object.values(dados)]);
}

before(async () => {
  if (!host) return;
  postgres = new PostgresService(config!);
  const acesso = new AcessoPostgres(postgres);
  servico = new RevisaoLoteService(new RevisaoLotePostgres(acesso, new EmpresaService(undefined as never, acesso)));
  lados.A = await semear("A");
  lados.B = await semear("B");
  comercial = await usuario(lados.A.empresa, "comercial", "comercial");
  const { A, B } = lados;
  for (let linha = 1; linha <= 30; linha++) await item(A, "Orçamento", linha);
  await item(A, "Orçamento", 31, { unidade: "furlong" });
  await item(A, "Orçamento", 32, { descricao: "   " });
  await item(A, "Orçamento", 33, { custo_unitario: -1 });
  await item(A, "Orçamento", 34, { quantidade: 2e9 });
  await item(A, "Orçamento", 35, { unidade: null, quantidade: null, custo_unitario: null });
  await item(A, "Orçamento", 36, { unidade: null });
  await item(A, "Orçamento", 37, { status: "rejeitado" });
  await item(A, "Orçamento", 38, { status: "aprovado" });
  await preco(A, "Materiais", 1);
  await preco(A, "Materiais", 2, { unidade: "XYZ" });
  await preco(A, "Outra", 1);
  await item(B, "Orçamento", 1);
  const { id: documento } = await um<{ id: number }>(`
    INSERT INTO documento (empresa_id, obra_id, nome_arquivo, s3_key, sha256, status)
    VALUES ($1, $2, 'Lote A antigo.xlsx', $3, $4, 'superado') RETURNING id
  `, [A.empresa, A.obra, `lote/${run}/A-antigo`, `${run}S`.padEnd(64, "0")]);
  superado = { ...A, documento };
  await item(superado, "Orçamento", 1);
  await preco(superado, "Materiais", 1);
});

after(async () => {
  if (!host) return;
  await dono.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [Object.values(lados).map(({ empresa }) => empresa)]);
  await dono.query("DELETE FROM usuario WHERE firebase_uid LIKE $1", [`lote-%-${run}`]);
  await dono.end();
  await postgres.onApplicationShutdown();
});

type Linha = { tabela: string; id: number; linha: number; alertas: string[]; status: string };
type Detalhe = { resumo: Record<string, number | string>; linhas_com_alerta: Linha[]; amostra: Linha[] };

test("PostgreSQL real: a fila lista só as abas da empresa com pendências, com os totais por situação", opcoes, async () => {
  const { A, B } = lados;
  const fila = await servico.listar(A.ator, A.empresa, { limite: 50, deslocamento: 0 }) as { total: number; itens: Record<string, unknown>[] };
  assert.equal(fila.total, 3);
  assert.deepEqual(fila.itens.map((a) => [a.aba, a.total, a.pendentes, a.aprovados, a.rejeitados, a.com_alerta]), [
    ["Orçamento", 38, 36, 1, 1, 5],
    ["Materiais", 2, 2, 0, 0, 1],
    ["Outra", 1, 1, 0, 0, 0],
  ]);
  assert.ok(fila.itens.every((a) => a.documento_id === A.documento && a.nome_arquivo === "Lote A.xlsx"));
  const filtrada = await servico.listar(A.ator, A.empresa, { busca: "mater", limite: 50, deslocamento: 0 }) as { total: number };
  assert.equal(filtrada.total, 1);
  const deslocada = await servico.listar(A.ator, A.empresa, { limite: 1, deslocamento: 1 }) as { total: number; itens: unknown[] };
  assert.deepEqual([deslocada.total, deslocada.itens.length], [3, 1]);
  const deB = await servico.listar(B.ator, B.empresa, { limite: 50, deslocamento: 0 }) as { total: number };
  assert.equal(deB.total, 1);
});

test("PostgreSQL real: o detalhe separa as linhas com alerta e entrega uma amostra espaçada das demais", opcoes, async () => {
  const { A } = lados;
  const detalhe = await servico.detalhar(A.ator, A.empresa, { documentoId: A.documento, aba: "Orçamento" }) as Detalhe;
  assert.deepEqual(detalhe.linhas_com_alerta.map((l) => [l.linha, l.alertas]), [
    [31, ["unidade_desconhecida"]], [32, ["descricao_vazia"]], [33, ["valor_fora_da_faixa"]],
    [34, ["valor_fora_da_faixa"]], [36, ["unidade_desconhecida"]],
  ]);
  assert.equal(detalhe.amostra.length, 20);
  assert.ok(detalhe.amostra.every((l) => l.alertas.length === 0 && l.status === "pendente"));
  const linhas = detalhe.amostra.map((l) => l.linha);
  assert.deepEqual(linhas, [...linhas].sort((a, b) => a - b));
  assert.ok(linhas.some((l) => l > 20), "a amostra cobre também o fim da aba");
  assert.equal(typeof detalhe.amostra[0].id, "number");
  const materiais = await servico.detalhar(A.ator, A.empresa, { documentoId: A.documento, aba: "Materiais" }) as Detalhe;
  assert.deepEqual(materiais.linhas_com_alerta.map((l) => [l.tabela, l.linha, l.alertas]), [["preco", 2, ["unidade_desconhecida"]]]);
  assert.deepEqual(materiais.amostra.map((l) => [l.tabela, l.linha]), [["preco", 1]]);
});

test("PostgreSQL real: aba inexistente ou de outra empresa responde 404", opcoes, async () => {
  const { A, B } = lados;
  const naoEncontrada = (erro: unknown) => erro instanceof ErroAcesso && erro.status === 404;
  await assert.rejects(servico.detalhar(A.ator, A.empresa, { documentoId: A.documento, aba: "Nenhuma" }), naoEncontrada);
  await assert.rejects(servico.detalhar(B.ator, B.empresa, { documentoId: A.documento, aba: "Orçamento" }), naoEncontrada);
  await assert.rejects(servico.aprovar(B.ator, B.empresa, { documentoId: A.documento, aba: "Orçamento", incluirAlertas: false }), naoEncontrada);
});

test("PostgreSQL real: quem não gerencia insumos não vê nem aprova", opcoes, async () => {
  const { A } = lados;
  const proibido = (erro: unknown) => erro instanceof ErroAcesso && erro.status === 403;
  await assert.rejects(servico.listar(comercial, A.empresa, { limite: 50, deslocamento: 0 }), proibido);
  await assert.rejects(servico.aprovar(comercial, A.empresa, { documentoId: A.documento, aba: "Orçamento", incluirAlertas: false }), proibido);
});

test("PostgreSQL real: incluir alertas exige justificativa e nada muda sem ela", opcoes, async () => {
  const { A } = lados;
  const resultado = await servico.aprovar(A.ator, A.empresa, { documentoId: A.documento, aba: "Orçamento", incluirAlertas: true });
  assert.deepEqual(resultado, { invalida: "Informe a justificativa para aprovar também as linhas com alerta." });
  const { rows: [{ pendentes }] } = await dono.query("SELECT count(*)::int AS pendentes FROM item_planilha WHERE documento_id = $1 AND status = 'pendente'", [A.documento]);
  assert.equal(pendentes, 36);
});

test("PostgreSQL real: a aprovação em lote deixa as linhas com alerta pendentes e audita cada linha aprovada", opcoes, async () => {
  const { A } = lados;
  const resultado = await servico.aprovar(A.ator, A.empresa, { documentoId: A.documento, aba: "Orçamento", incluirAlertas: false });
  assert.deepEqual(resultado, { resultado: { documento_id: A.documento, aba: "Orçamento", aprovadas: 31, ignoradas_com_alerta: 5 } });
  const { rows } = await dono.query(`
    SELECT linha, status, revisado_por, revisado_em IS NOT NULL AS revisado FROM item_planilha
    WHERE empresa_id = $1 AND documento_id = $2 AND aba = 'Orçamento' ORDER BY linha`, [A.empresa, A.documento]);
  const porLinha = new Map(rows.map((r) => [r.linha, r]));
  for (const linha of [...Array(30).keys()].map((n) => n + 1).concat([35])) {
    assert.equal(porLinha.get(linha).status, "aprovado", `linha ${linha}`);
    assert.equal(porLinha.get(linha).revisado_por, A.ator.usuario.id);
    assert.ok(porLinha.get(linha).revisado);
  }
  for (const linha of [31, 32, 33, 34, 36]) assert.equal(porLinha.get(linha).status, "pendente", `linha ${linha}`);
  assert.equal(porLinha.get(37).status, "rejeitado");
  assert.equal(porLinha.get(38).status, "aprovado");
  assert.equal(porLinha.get(38).revisado_por, null);
  const { rows: [auditoria] } = await dono.query(`
    SELECT count(*)::int AS total, bool_and(dados_depois ->> 'revisao' = 'aprovar') AS aprovar,
           bool_and((dados_depois ->> 'lote')::boolean) AS lote, bool_and(usuario_id = $2) AS autor
    FROM log_auditoria WHERE empresa_id = $1 AND entidade = 'item_planilha'`, [A.empresa, A.ator.usuario.id]);
  assert.deepEqual(auditoria, { total: 31, aprovar: true, lote: true, autor: true });
  const { rows: [fila] } = await dono.query("SELECT count(*)::int AS total FROM item_busca_pendente WHERE item_id = ANY(SELECT id FROM item_planilha WHERE empresa_id = $1)", [A.empresa]);
  assert.ok(fila.total >= 31, "os itens aprovados entram na fila de indexação da busca");
});

test("PostgreSQL real: aprovar de novo não aprova nada além do que restou pendente", opcoes, async () => {
  const { A } = lados;
  const resultado = await servico.aprovar(A.ator, A.empresa, { documentoId: A.documento, aba: "Orçamento", incluirAlertas: false });
  assert.deepEqual(resultado, { resultado: { documento_id: A.documento, aba: "Orçamento", aprovadas: 0, ignoradas_com_alerta: 5 } });
});

test("PostgreSQL real: com justificativa, as linhas com alerta também são aprovadas e o histórico do preço mostra o lote", opcoes, async () => {
  const { A } = lados;
  const resultado = await servico.aprovar(A.ator, A.empresa, {
    documentoId: A.documento, aba: "Materiais", incluirAlertas: true, justificativa: "Conferi a unidade na planilha",
  });
  assert.deepEqual(resultado, { resultado: { documento_id: A.documento, aba: "Materiais", aprovadas: 2, ignoradas_com_alerta: 0 } });
  const { rows } = await dono.query(`
    SELECT c.status, l.dados_depois ->> 'justificativa' AS justificativa
    FROM custo_insumo_referencia c JOIN log_auditoria l ON l.entidade = 'custo_insumo_referencia' AND l.entidade_id = c.id::text
    WHERE c.empresa_id = $1 AND c.aba = 'Materiais' ORDER BY c.linha`, [A.empresa]);
  assert.deepEqual(rows, [
    { status: "aprovado", justificativa: "Conferi a unidade na planilha" },
    { status: "aprovado", justificativa: "Conferi a unidade na planilha" },
  ]);
  const { rows: [outra] } = await dono.query("SELECT status FROM custo_insumo_referencia WHERE empresa_id = $1 AND aba = 'Outra'", [A.empresa]);
  assert.equal(outra.status, "pendente");
});

test("PostgreSQL real: a aprovação não toca nas linhas de outra empresa", opcoes, async () => {
  const { B } = lados;
  const { rows: [linha] } = await dono.query("SELECT status FROM item_planilha WHERE empresa_id = $1", [B.empresa]);
  assert.equal(linha.status, "pendente");
});

test("PostgreSQL real: documento superado fica fora do detalhe e da aprovação em lote", opcoes, async () => {
  const naoEncontrada = (erro: unknown) => erro instanceof ErroAcesso && erro.status === 404;
  for (const aba of ["Orçamento", "Materiais"]) {
    await assert.rejects(servico.detalhar(superado.ator, superado.empresa, { documentoId: superado.documento, aba }), naoEncontrada);
    await assert.rejects(servico.aprovar(superado.ator, superado.empresa, {
      documentoId: superado.documento, aba, incluirAlertas: true, justificativa: "Conferi",
    }), naoEncontrada);
  }
  const { rows } = await dono.query(`
    SELECT status FROM item_planilha WHERE documento_id = $1
    UNION ALL SELECT status FROM custo_insumo_referencia WHERE documento_id = $1`, [superado.documento]);
  assert.deepEqual(rows, [{ status: "pendente" }, { status: "pendente" }]);
});
