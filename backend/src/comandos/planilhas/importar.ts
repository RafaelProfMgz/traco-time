import { readdir, stat } from "node:fs/promises";
import { basename, extname, join, sep } from "node:path";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { ErroDoBanco, semValores } from "../erro-banco";
import { extrair } from "./extracao";
import {
  COM_OBRA,
  documento,
  gravar,
  novoResumo,
  Obras,
  TABELAS_IMPORTADAS,
  type Cliente,
  type Resumo,
} from "./gravacao";
import { lerAbas } from "./leitura";

export const EXTENSOES = new Set([".xlsx", ".xlsm", ".xlsb"]);
export const LIMITE_PADRAO_MB = 50;
const BYTES_POR_MB = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ErroDeUso extends Error {
  constructor(
    mensagem: string,
    readonly codigoSaida = 1,
  ) {
    super(mensagem);
  }
}

export interface ConfigBanco {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

/** Papel de runtime (sujeito ao RLS): o contexto da empresa vale em toda a transação. */
export function lerConfigBanco(env: NodeJS.ProcessEnv = process.env): ConfigBanco {
  const obrigatorio = (nome: string) => {
    const valor = env[nome]?.trim();
    if (!valor) throw new ErroDeUso(`${nome} é obrigatório`);
    return valor;
  };
  const porta = Number(env.DB_PORT ?? "5432");
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new ErroDeUso("DB_PORT deve ser uma porta válida");
  return {
    host: obrigatorio("DB_HOST"),
    port: porta,
    database: obrigatorio("DB_NAME"),
    user: obrigatorio("DB_APP_USER"),
    password: obrigatorio("DB_APP_PASSWORD"),
  };
}

/** Tamanho máximo por arquivo, em bytes: `PLANILHAS_TAMANHO_MAX_MB` (padrão 50). */
export function lerLimiteBytes(env: NodeJS.ProcessEnv = process.env): number {
  const bruto = env.PLANILHAS_TAMANHO_MAX_MB?.trim();
  if (!bruto) return LIMITE_PADRAO_MB * BYTES_POR_MB;
  const mb = Number(bruto);
  if (!Number.isFinite(mb) || mb <= 0) throw new ErroDeUso("PLANILHAS_TAMANHO_MAX_MB deve ser um número de megabytes maior que zero");
  return Math.floor(mb * BYTES_POR_MB);
}

/** Executa numa transação com `app.empresa_id` fixado; desfaz tudo quando `desfazer` é verdadeiro. */
export async function naTransacaoDaEmpresa<T>(
  config: ConfigBanco,
  empresaId: string,
  desfazer: boolean,
  executar: (db: Cliente) => Promise<T>,
): Promise<T> {
  const pool = new Pool({ ...config, max: 1 });
  pool.on("error", () => undefined);
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query(
      "SELECT set_config('app.empresa_id', $1, true), set_config('app.usuario_id', '', true), set_config('app.firebase_uid', '', true)",
      [empresaId],
    );
    const resultado = await executar(cliente);
    await cliente.query(desfazer ? "ROLLBACK" : "COMMIT");
    return resultado;
  } catch (erro) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw erro;
  } finally {
    cliente.release();
    await pool.end();
  }
}

async function listarArquivos(pasta: string): Promise<string[]> {
  const entradas = await readdir(pasta, { recursive: true, withFileTypes: true });
  return entradas
    .filter((e) => (e.isFile() || e.isSymbolicLink()) && EXTENSOES.has(extname(e.name).toLowerCase()) && !e.name.startsWith("~$"))
    .map((e) => join(e.parentPath, e.name))
    .sort((a, b) => {
      const pa = a.split(sep);
      const pb = b.split(sep);
      for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
        if (pa[i] !== pb[i]) return (pa[i] as string) < (pb[i] as string) ? -1 : 1;
      }
      return pa.length - pb.length;
    });
}

export async function importar(
  pasta: string,
  empresaId: string,
  ensaio: boolean,
  config: ConfigBanco,
  limiteBytes: number = LIMITE_PADRAO_MB * BYTES_POR_MB,
): Promise<Resumo> {
  const resumo = novoResumo();
  const arquivos = await listarArquivos(pasta);
  resumo.arquivos = arquivos.length;
  await naTransacaoDaEmpresa(config, empresaId, ensaio, async (db) => {
    const { rows } = await db.query("SELECT id FROM empresa WHERE id = $1", [empresaId]);
    if (!rows.length) throw new ErroDeUso(`Empresa ${empresaId} não existe.`);
    const obras = new Obras(db, empresaId, resumo);
    // Arquivos com obras e status primeiro, para os demais acharem a obra criada.
    const lidos = [];
    for (const caminho of arquivos) {
      try {
        // O tamanho é conferido antes de abrir o arquivo: o leitor de XLSX carrega a planilha inteira na memória.
        const { size } = await stat(caminho);
        if (size > limiteBytes) {
          resumo.erros.push(`${basename(caminho)}: arquivo de ${mb(size)} MB acima do limite de ${mb(limiteBytes)} MB (PLANILHAS_TAMANHO_MAX_MB), não lido`);
          continue;
        }
        lidos.push({ caminho, ext: extrair(await lerAbas(caminho, extname(caminho).toLowerCase())) });
      } catch (erro) {
        // arquivo corrompido ou formato não suportado não para o lote
        const motivo = erro instanceof Error ? `${erro.name}${erro.name === "FormatoNaoSuportado" ? ` (${erro.message})` : ""}` : "Error";
        resumo.erros.push(`${basename(caminho)}: ${motivo}`);
      }
    }
    lidos.sort((a, b) => Number(a.ext.obrasComStatus.size === 0) - Number(b.ext.obrasComStatus.size === 0));
    for (const { caminho, ext } of lidos) {
      // A obra do arquivo (COP) é resolvida antes de catalogar, para reaproveitar o documento que já esteja nela.
      for (const [cod, [nome, status, classe]] of ext.obrasComStatus) await obras.criarSeFaltar(cod, nome, status, classe);
      const obraDoArquivo = ext.obraDoDocumento ? await obras.achar(ext.obraDoDocumento) : null;
      const doc = await documento(db, empresaId, caminho, resumo, obraDoArquivo);
      try {
        await gravar(db, empresaId, doc, ext, obras, resumo);
      } catch (erro) {
        // A transação já está abortada: o lote inteiro falha, e só código, tabela e origem saem (a mensagem do `pg` traz valores).
        const seguro = semValores(erro);
        throw seguro instanceof ErroDoBanco ? seguro.comArquivo(basename(caminho)) : seguro;
      }
      resumo.abasIgnoradas.set(basename(caminho), ext.abasIgnoradas);
    }
  });
  return resumo;
}

function mb(bytes: number): string {
  return (bytes / BYTES_POR_MB).toFixed(1);
}

export function formatarResumo(r: Resumo, ensaio: boolean): string[] {
  const prefixo = ensaio ? "ENSAIO (nada gravado): " : "";
  const linhas = [`${prefixo}arquivos: ${r.arquivos} | documentos novos: ${r.documentosNovos} | obras criadas: ${r.obrasCriadas.length}`];
  for (const tabela of TABELAS_IMPORTADAS) {
    const lidos = r.lidos.get(tabela) ?? 0;
    if (!lidos) continue;
    const sem = COM_OBRA.has(tabela) ? ` | sem obra: ${r.semObra.get(tabela) ?? 0}` : "";
    linhas.push(`  ${tabela}: lidos ${lidos} | novos ${r.gravados.get(tabela) ?? 0}${sem}`);
  }
  for (const [arquivo, abas] of r.abasIgnoradas) {
    if (abas.length) linhas.push(`  só na forma bruta (planilha_linha) em ${arquivo}: ${abas.join(", ")}`);
  }
  for (const erro of r.erros) linhas.push(`  erro: ${erro}`);
  return linhas;
}

const USO = "uso: importar-planilhas <pasta> --empresa-id <uuid> [--ensaio]";

export function lerArgumentos(argv: string[]): { pasta: string; empresaId: string; ensaio: boolean } {
  let lido;
  try {
    lido = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { "empresa-id": { type: "string" }, ensaio: { type: "boolean", default: false } },
    });
  } catch (erro) {
    throw new ErroDeUso(`${USO}\n${erro instanceof Error ? erro.message : ""}`, 2);
  }
  const empresaId = lido.values["empresa-id"];
  if (lido.positionals.length !== 1 || !empresaId) {
    throw new ErroDeUso(`${USO}\nargumentos obrigatórios: pasta, --empresa-id`, 2);
  }
  if (!UUID.test(empresaId)) throw new ErroDeUso(`--empresa-id inválido: ${empresaId}`, 2);
  return { pasta: lido.positionals[0] as string, empresaId: empresaId.toLowerCase(), ensaio: lido.values.ensaio === true };
}

/** Entrada do comando `importar-planilhas`. Devolve o código de saída. */
export async function executar(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  try {
    const { pasta, empresaId, ensaio } = lerArgumentos(argv);
    const info = await stat(pasta).catch(() => null);
    if (!info?.isDirectory()) throw new ErroDeUso(`Pasta não encontrada: ${pasta}`);
    const resumo = await importar(pasta, empresaId, ensaio, lerConfigBanco(env), lerLimiteBytes(env));
    for (const linha of formatarResumo(resumo, ensaio)) process.stdout.write(`${linha}\n`);
    return resumo.erros.length ? 1 : 0;
  } catch (erro) {
    if (erro instanceof ErroDeUso) {
      process.stderr.write(`${erro.message}\n`);
      return erro.codigoSaida;
    }
    // Sem mensagem do driver: ela pode trazer valores das células.
    const seguro = semValores(erro);
    if (seguro instanceof ErroDoBanco) {
      process.stderr.write(`Falha na importação: ${seguro.message}\n`);
      return 1;
    }
    const codigo = (erro as { code?: unknown })?.code;
    process.stderr.write(
      `Falha na importação: ${erro instanceof Error ? erro.name : "erro desconhecido"}${typeof codigo === "string" ? ` (${codigo})` : ""}\n`,
    );
    return 1;
  }
}
