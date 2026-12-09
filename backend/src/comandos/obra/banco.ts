import type { Pool, PoolClient } from "pg";
import type { PostgresService } from "../../infra/database/postgres.service";
import { origemDoLote, semValores } from "../erro-banco";
import { LOTE, type Item } from "./planilha";
import { ErroDeUso } from "./erros";

export interface Cliente {
  query(sql: string, valores?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** Executa um bloco numa transação do papel de runtime, com a empresa fixada para o RLS (como `fixar_contexto` do legado). */
export interface Transacoes {
  transacao<T>(empresaId: string, executar: (cliente: Cliente) => Promise<T>): Promise<T>;
}

export class TransacoesPostgres implements Transacoes {
  constructor(private readonly postgres: Pick<PostgresService, "transaction">) {}

  transacao<T>(empresaId: string, executar: (cliente: Cliente) => Promise<T>): Promise<T> {
    return this.postgres.transaction(async (cliente: PoolClient) => {
      await cliente.query(
        "SELECT set_config('app.empresa_id', $1, true), set_config('app.usuario_id', '', true), set_config('app.firebase_uid', '', true)",
        [empresaId],
      );
      return executar(cliente);
    });
  }
}

export type StatusDocumento = "na_fila" | "processando" | "concluido" | "erro" | "superado";

export interface NovoDocumento {
  empresaId: string;
  obraId: number;
  nomeArquivo: string;
  caminhoRelativo: string;
  extensao: string | null;
  tamanhoBytes: number;
  disciplina: string | null;
  revisao: string | null;
  s3Key: string;
  sha256: string;
}

export interface IdentidadeObra {
  obraId?: number;
  chaveObra?: string;
  tipologia?: string;
  statusObra?: string;
}

export async function obterObra(c: Cliente, empresaId: string, nome: string, opcoes: IdentidadeObra): Promise<number> {
  if (opcoes.chaveObra) {
    const nova = await c.query(
      `INSERT INTO obra (empresa_id, nome, tipologia, status, chave_origem) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (empresa_id, chave_origem) DO NOTHING RETURNING id`,
      [empresaId, nome, opcoes.tipologia ?? "não identificado", opcoes.statusObra ?? "planejada", opcoes.chaveObra],
    );
    if (nova.rows[0]) return nova.rows[0].id as number;
    const id = await buscarObra(c, empresaId, nome, opcoes);
    if (id !== null) return id;
    throw new ErroDeUso("A obra da chave de origem deixou de existir. Tente novamente.");
  }

  if (!opcoes.obraId) {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 0))", [empresaId, nome]);
  }
  const existente = await buscarObra(c, empresaId, nome, opcoes);
  if (existente !== null) return existente;
  if (opcoes.obraId) throw new ErroDeUso("Obra não encontrada na empresa.");
  const nova = await c.query(
    "INSERT INTO obra (empresa_id, nome, tipologia, status) VALUES ($1, $2, $3, $4) RETURNING id",
    [empresaId, nome, opcoes.tipologia ?? "não identificado", opcoes.statusObra ?? "planejada"],
  );
  return (nova.rows[0] as { id: number }).id;
}

export async function buscarObra(c: Cliente, empresaId: string, nome: string, { obraId, chaveObra }: IdentidadeObra): Promise<number | null> {
  const coluna = obraId ? "id" : chaveObra ? "chave_origem" : "nome";
  const r = await c.query(`SELECT id FROM obra WHERE empresa_id = $1 AND ${coluna} = $2 ORDER BY id LIMIT 2`,
    [empresaId, obraId ?? chaveObra ?? nome]);
  if (r.rows.length > 1) throw new ErroDeUso("Há mais de uma obra com este nome. Informe --obra-id ou --chave-obra.");
  return r.rows[0] ? (r.rows[0].id as number) : null;
}

export async function empresaVisivel(c: Cliente, empresaId: string): Promise<boolean> {
  const r = await c.query("SELECT 1 FROM empresa WHERE id = $1", [empresaId]);
  return r.rows.length > 0;
}

export async function buscarDocumentoPorHash(c: Cliente, empresaId: string, sha256: string, obraId: number): Promise<number | null> {
  const r = await c.query("SELECT id FROM documento WHERE empresa_id = $1 AND sha256 = $2 AND obra_id = $3", [empresaId, sha256, obraId]);
  return r.rows[0] ? (r.rows[0].id as number) : null;
}

export async function chaveDeArquivoExistente(c: Cliente, empresaId: string, sha256: string): Promise<string | undefined> {
  const r = await c.query(`SELECT s3_key FROM documento WHERE empresa_id = $1 AND sha256 = $2
    ORDER BY (status = 'concluido' AND s3_key NOT LIKE 'local/%') DESC, id LIMIT 1`, [empresaId, sha256]);
  return r.rows[0]?.s3_key as string | undefined;
}

export async function vincularDocumentoObra(c: Cliente, empresaId: string, documentoId: number, obraId: number, usuarioId?: string) {
  await c.query(`INSERT INTO documento_vinculo (empresa_id, documento_id, obra_id, criado_por) VALUES ($1, $2, $3, $4)
    ON CONFLICT (documento_id, obra_id) WHERE obra_id IS NOT NULL DO NOTHING`, [empresaId, documentoId, obraId, usuarioId ?? null]);
}

export async function criarDocumento(c: Cliente, d: NovoDocumento): Promise<number | null> {
  const r = await c.query(
    `INSERT INTO documento (empresa_id, obra_id, nome_arquivo, caminho_relativo, extensao, tamanho_bytes,
                            disciplina, revisao, s3_key, sha256, status, metadados)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       CASE WHEN $9 NOT LIKE 'local/%' AND fonte.id IS NOT NULL THEN 'concluido' ELSE 'na_fila' END::status_documento,
       CASE WHEN fonte.metadados ? 'content_type' THEN jsonb_build_object('content_type', fonte.metadados->'content_type') END
     FROM (SELECT 1) base LEFT JOIN LATERAL (
       SELECT id, metadados FROM documento
       WHERE empresa_id = $1 AND s3_key = $9 AND sha256 = $10 AND status = 'concluido'
       ORDER BY id LIMIT 1
     ) fonte ON true
     ON CONFLICT (empresa_id, obra_id, sha256) DO NOTHING RETURNING id`,
    [d.empresaId, d.obraId, d.nomeArquivo, d.caminhoRelativo, d.extensao, d.tamanhoBytes, d.disciplina, d.revisao, d.s3Key, d.sha256],
  );
  return r.rows[0] ? (r.rows[0].id as number) : null;
}

export async function marcarDocumento(c: Cliente, documentoId: number, status: StatusDocumento): Promise<void> {
  await c.query("UPDATE documento SET status = $2, atualizado_em = now() WHERE id = $1", [documentoId, status]);
}

export interface Origem {
  empresaId: string;
  obraId: number;
  documentoId: number;
}

const COLUNAS_ITEM = `aba, linha, codigo, descricao, descricao_normalizada, unidade, quantidade, coeficiente, custo_unitario, custo_total`;

/** Executa o INSERT de um lote; falha do banco sai só com código, tabela e origem do lote (a mensagem do driver traz valores de célula). */
async function inserirLote(
  c: Cliente, tabela: string, origem: readonly { aba: string; linha: number }[], sql: string, valores: unknown[],
) {
  try {
    return await c.query(sql, valores);
  } catch (erro) {
    throw semValores(erro, tabela, origemDoLote(origem));
  }
}

/** Item por origem (documento, aba, linha): reprocessar não duplica nem altera o que já existe (nem o que foi revisado). */
export async function inserirItens(c: Cliente, o: Origem, itens: readonly { aba: string; item: Item }[]): Promise<number> {
  let novos = 0;
  for (let i = 0; i < itens.length; i += LOTE) {
    const lote = itens.slice(i, i + LOTE);
    const r = await inserirLote(
      c, "item_planilha", lote.map((x) => ({ aba: x.aba, linha: x.item.linha })),
      `INSERT INTO item_planilha (empresa_id, obra_id, documento_id, ${COLUNAS_ITEM}, status)
       SELECT $1::uuid, $2::int, $3::int, t.aba, t.linha, t.codigo, t.descricao, t.dn, t.unidade,
              t.q::numeric, t.c::numeric, t.cu::numeric, t.ct::numeric, 'pendente'
       FROM unnest($4::text[], $5::int[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[], $13::text[])
            AS t(aba, linha, codigo, descricao, dn, unidade, q, c, cu, ct)
       ON CONFLICT (documento_id, aba, linha) DO NOTHING`,
      [
        o.empresaId, o.obraId, o.documentoId,
        lote.map((x) => x.aba), lote.map((x) => x.item.linha), lote.map((x) => x.item.codigo),
        lote.map((x) => x.item.descricao), lote.map((x) => x.item.descricaoNormalizada), lote.map((x) => x.item.unidade),
        lote.map((x) => x.item.quantidade), lote.map((x) => x.item.coeficiente),
        lote.map((x) => x.item.custoUnitario), lote.map((x) => x.item.custoTotal),
      ],
    );
    novos += r.rowCount ?? 0;
  }
  return novos;
}

export interface LinhaBruta {
  aba: string;
  linha: number;
  /** JSON já serializado. */
  valores: string;
}

export async function inserirLinhasBrutas(c: Cliente, o: Origem, linhas: readonly LinhaBruta[]): Promise<number> {
  let novas = 0;
  for (let i = 0; i < linhas.length; i += LOTE) {
    const lote = linhas.slice(i, i + LOTE);
    const r = await inserirLote(
      c, "planilha_linha", lote,
      `INSERT INTO planilha_linha (empresa_id, obra_id, documento_id, aba, linha, valores)
       SELECT $1::uuid, $2::int, $3::int, t.aba, t.linha, t.valores::jsonb
       FROM unnest($4::text[], $5::int[], $6::text[]) AS t(aba, linha, valores)
       ON CONFLICT (documento_id, aba, linha) DO NOTHING`,
      [o.empresaId, o.obraId, o.documentoId, lote.map((x) => x.aba), lote.map((x) => x.linha), lote.map((x) => x.valores)],
    );
    novas += r.rowCount ?? 0;
  }
  return novas;
}

export async function contarDaObra(c: Cliente, obraId: number): Promise<{ itens: number; linhasBrutas: number }> {
  const itens = await c.query("SELECT count(*)::int AS n FROM item_planilha WHERE obra_id = $1", [obraId]);
  const brutas = await c.query("SELECT count(*)::int AS n FROM planilha_linha WHERE obra_id = $1", [obraId]);
  return { itens: (itens.rows[0] as { n: number }).n, linhasBrutas: (brutas.rows[0] as { n: number }).n };
}

/** Papel dono do banco (o `migration_url` do legado), usado só para achar ou criar a empresa pelo nome: o RLS esconde as demais empresas do papel de runtime. */
export class EmpresasAdmin {
  constructor(private readonly pool: Pick<Pool, "query" | "end">) {}

  async obterOuCriar(nome: string): Promise<string> {
    const achada = await this.buscar(nome);
    if (achada) return achada;
    const plano = await this.pool.query("SELECT id FROM plano ORDER BY criado_em LIMIT 1");
    if (!plano.rows[0]) throw new Error("Nenhum plano cadastrado. Aplique as migrações (`pnpm db:migrate`) primeiro.");
    const nova = await this.pool.query("INSERT INTO empresa (nome, plano_id) VALUES ($1, $2) RETURNING id", [nome, plano.rows[0].id]);
    return (nova.rows[0] as { id: string }).id;
  }

  async buscar(nome: string): Promise<string | null> {
    const r = await this.pool.query("SELECT id FROM empresa WHERE nome = $1 ORDER BY criado_em, id LIMIT 1", [nome]);
    return r.rows[0] ? (r.rows[0].id as string) : null;
  }

  encerrar(): Promise<void> {
    return this.pool.end();
  }
}
