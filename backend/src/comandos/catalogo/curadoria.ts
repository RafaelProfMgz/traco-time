import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { ErroDoBanco, semValores } from "../erro-banco";
import { ErroDeUso } from "../sinapi/erros";
import { lerConfigBanco, type ConfigBanco } from "../sinapi/importar";
import { conteudoSha256, lerObraModelo, ModeloInvalido, type ObraModelo } from "./modelo";

export interface Cliente {
  query(texto: string, valores?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface Publicacao {
  id: string;
  codigo: string;
  versao: number;
  nova: boolean;
}

export interface Retirada {
  id: string;
  codigo: string;
  versao: number;
  jaRetirada: boolean;
}

const USO = [
  "uso: publicar-obra-modelo publicar <obra-modelo.json> [--ensaio]",
  "     publicar-obra-modelo retirar <versao_id> --motivo \"texto\"",
].join("\n");
const PERMISSAO_NEGADA = "42501";
const MAXIMO_BIGINT = 9223372036854775807n;

/**
 * Publica a obra-modelo como versão nova do código, dentro da transação de quem chama. Conteúdo idêntico a uma versão
 * publicada do mesmo código devolve essa versão, sem gravar. Idêntico a uma versão retirada é recusado: a retirada
 * foi deliberada, e voltar exige conteúdo novo (nova versão).
 */
export async function publicar(db: Cliente, modelo: ObraModelo): Promise<Publicacao> {
  const sha = conteudoSha256(modelo);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`modelo-obra:${modelo.codigo}`]);
  const { rows: [existente] } = await db.query(
    "SELECT id::text AS id, versao, estado FROM modelo_obra_versao WHERE codigo = $1 AND conteudo_sha256 = $2",
    [modelo.codigo, sha],
  );
  if (existente) {
    if (existente.estado === "retirada") {
      throw new ErroDeUso(`Conteúdo idêntico à versão ${existente.versao} de ${modelo.codigo} (id ${existente.id}), que foi retirada; `
        + "para publicar de novo, altere o conteúdo (vira uma versão nova).");
    }
    return { id: existente.id as string, codigo: modelo.codigo, versao: existente.versao as number, nova: false };
  }
  const { rows: [proxima] } = await db.query(
    "SELECT (coalesce(max(versao), 0) + 1)::int AS versao FROM modelo_obra_versao WHERE codigo = $1", [modelo.codigo],
  );
  const versao = proxima.versao as number;
  const { rows: [inserida] } = await db.query(`
    INSERT INTO modelo_obra_versao (codigo, versao, titulo, tipologia, uf, porte_min_m2, porte_max_m2, area_m2, data_base,
                                    origem, autorizacao_uso, conteudo_sha256)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ($9::text || '-01')::date, $10, $11, $12) RETURNING id::text AS id
  `, [modelo.codigo, versao, modelo.titulo, modelo.tipologia, modelo.uf, modelo.porte_min_m2, modelo.porte_max_m2, modelo.area_m2,
    modelo.data_base, modelo.origem, modelo.autorizacao_uso, sha]);
  const id = inserida.id as string;
  const q = modelo.quantitativos;
  await db.query(`
    INSERT INTO modelo_obra_quantitativo (versao_id, ordem, item, unidade, quantidade)
    SELECT $1::bigint, t.ordem, t.item, t.unidade, t.quantidade
    FROM unnest($2::int[], $3::text[], $4::text[], $5::numeric[]) AS t(ordem, item, unidade, quantidade)
  `, [id, q.map((_, i) => i + 1), q.map((l) => l.item), q.map((l) => l.unidade), q.map((l) => l.quantidade)]);
  const f = modelo.fatores;
  if (f.length) {
    await db.query(`
      INSERT INTO modelo_obra_fator (versao_id, ordem, servico, insumo, unidade, por_unidade, fator)
      SELECT $1::bigint, t.ordem, t.servico, t.insumo, t.unidade, t.por_unidade, t.fator
      FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::numeric[])
        AS t(ordem, servico, insumo, unidade, por_unidade, fator)
    `, [id, f.map((_, i) => i + 1), f.map((l) => l.servico), f.map((l) => l.insumo), f.map((l) => l.unidade),
      f.map((l) => l.por_unidade), f.map((l) => l.fator)]);
  }
  return { id, codigo: modelo.codigo, versao, nova: true };
}

/** Retira a versão da listagem sem apagar nada: orçamentos que a citam continuam abrindo. Retirar de novo não muda nada. */
export async function retirar(db: Cliente, id: string, motivo: string): Promise<Retirada> {
  // Espera os orçamentos em curso que já checaram esta versão (trava compartilhada em `modelosPublicados`).
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('modelo-obra-versao:' || $1::bigint, 0))", [id]);
  const { rows: [versao] } = await db.query(
    "SELECT codigo, versao, estado FROM modelo_obra_versao WHERE id = $1::bigint FOR UPDATE", [id],
  );
  if (!versao) throw new ErroDeUso(`Versão de obra-modelo não encontrada: ${id}`);
  const base = { id, codigo: versao.codigo as string, versao: versao.versao as number };
  if (versao.estado === "retirada") return { ...base, jaRetirada: true };
  await db.query(
    "UPDATE modelo_obra_versao SET estado = 'retirada', retirada_em = now(), motivo_retirada = $2 WHERE id = $1::bigint",
    [id, motivo],
  );
  return { ...base, jaRetirada: false };
}

type Pedido =
  | { acao: "publicar"; arquivo: string; ensaio: boolean }
  | { acao: "retirar"; id: string; motivo: string };

export function lerArgumentos(argv: string[]): Pedido {
  let lido;
  try {
    lido = parseArgs({
      args: argv, allowPositionals: true,
      options: { ensaio: { type: "boolean", default: false }, motivo: { type: "string" } },
    });
  } catch (erro) {
    throw new ErroDeUso(`${USO}\n${erro instanceof Error ? erro.message : ""}`, 2);
  }
  const [acao, alvo, ...sobra] = lido.positionals;
  if (!alvo || sobra.length) throw new ErroDeUso(USO, 2);
  if (acao === "publicar") {
    if (lido.values.motivo !== undefined) throw new ErroDeUso(`${USO}\n--motivo só vale para retirar`, 2);
    return { acao, arquivo: alvo, ensaio: lido.values.ensaio === true };
  }
  if (acao === "retirar") {
    if (lido.values.ensaio) throw new ErroDeUso(`${USO}\n--ensaio só vale para publicar`, 2);
    if (!/^[1-9]\d{0,18}$/.test(alvo) || BigInt(alvo) > MAXIMO_BIGINT) throw new ErroDeUso(`versao_id inválido: ${alvo}`, 2);
    const motivo = lido.values.motivo?.trim();
    if (!motivo) throw new ErroDeUso(`${USO}\n--motivo é obrigatório para retirar`, 2);
    if (motivo.length > 2000) throw new ErroDeUso("--motivo com mais de 2000 caracteres", 2);
    return { acao, id: alvo, motivo };
  }
  throw new ErroDeUso(USO, 2);
}

export async function lerArquivo(caminho: string): Promise<ObraModelo> {
  const info = await stat(caminho).catch(() => null);
  if (!info?.isFile()) throw new ErroDeUso(`Arquivo não encontrado: ${caminho}`);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(caminho, "utf8"));
  } catch {
    throw new ErroDeUso(`JSON inválido: ${caminho}`);
  }
  return lerObraModelo(json);
}

async function emTransacao<T>(config: ConfigBanco, executar: (db: Cliente) => Promise<T>): Promise<T> {
  const cliente = new Client(config);
  cliente.on("error", () => undefined);
  await cliente.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await executar(cliente as unknown as Cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (erro) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw erro;
  } finally {
    await cliente.end();
  }
}

/** Entrada do comando `publicar-obra-modelo`. Devolve o código de saída. */
export async function executar(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const escrever = (linha: string) => process.stdout.write(`${linha}\n`);
  try {
    const pedido = lerArgumentos(argv);
    if (pedido.acao === "publicar") {
      const modelo = await lerArquivo(pedido.arquivo);
      if (pedido.ensaio) {
        escrever(`ENSAIO (nada gravado): ${modelo.codigo} válida, ${modelo.quantitativos.length} quantitativo(s), `
          + `${modelo.fatores.length} fator(es), conteúdo ${conteudoSha256(modelo)}`);
        return 0;
      }
      const r = await emTransacao(lerConfigBanco(env), (db) => publicar(db, modelo));
      escrever(r.nova ? `${r.codigo} versão ${r.versao} publicada (id ${r.id})`
        : `${r.codigo}: conteúdo idêntico à versão ${r.versao} publicada (id ${r.id}); nada gravado`);
      return 0;
    }
    const r = await emTransacao(lerConfigBanco(env), (db) => retirar(db, pedido.id, pedido.motivo));
    escrever(r.jaRetirada ? `${r.codigo} versão ${r.versao} (id ${r.id}) já estava retirada; nada mudou`
      : `${r.codigo} versão ${r.versao} (id ${r.id}) retirada da listagem; orçamentos que a citam continuam legíveis`);
    return 0;
  } catch (erro) {
    if (erro instanceof ErroDeUso) {
      process.stderr.write(`${erro.message}\n`);
      return erro.codigoSaida;
    }
    if (erro instanceof ModeloInvalido) {
      process.stderr.write(`Obra-modelo inválida, nada gravado:\n${erro.problemas.map((p) => `  - ${p}`).join("\n")}\n`);
      return 1;
    }
    const seguro = semValores(erro);
    if (seguro instanceof ErroDoBanco) {
      const dica = seguro.codigo === PERMISSAO_NEGADA ? " (use o papel dono em DB_USER: o papel de runtime só lê o catálogo)" : "";
      process.stderr.write(`Falha na curadoria, nada gravado: ${seguro.message}${dica}\n`);
      return 1;
    }
    const codigo = (erro as { code?: unknown })?.code;
    process.stderr.write(
      `Falha na curadoria, nada gravado: ${erro instanceof Error ? erro.name : "erro desconhecido"}${typeof codigo === "string" ? ` (${codigo})` : ""}\n`,
    );
    return 1;
  }
}
