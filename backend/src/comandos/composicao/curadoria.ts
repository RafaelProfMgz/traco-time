import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { publicarVersao } from "../../modules/acervo/application/composicoes.service";
import { ComposicaoInvalida, type Composicao, type NovaComposicao } from "../../modules/acervo/domain/composicao";
import { ComposicoesComumTx } from "../../modules/acervo/infra/composicoes-postgres";
import { lerNovaComposicao } from "../../modules/acervo/presentation/http/composicoes.schema";
import { ErroDoBanco, semValores } from "../erro-banco";
import { ErroDeUso } from "../sinapi/erros";
import { lerConfigBanco, type ConfigBanco } from "../sinapi/importar";

export interface Cliente {
  query(texto: string, valores?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

const USO = "uso: publicar-composicao <composicao.json> [--ensaio]";
const PERMISSAO_NEGADA = "42501";

/** Problemas do JSON em linhas legíveis (`itens.0.coeficiente: ...`), a partir da lista do 422. */
export const problemas = (detail: object[]) => (detail as { loc: (string | number)[]; msg: string }[])
  .map(({ loc, msg }) => `${loc.length ? loc.join(".") : "(raiz)"}: ${msg}`);

export function lerComposicao(json: unknown): NovaComposicao {
  const lido = lerNovaComposicao(json, { comFonte: true, loc: [] });
  if (!lido.ok) throw new ComposicaoInvalida(lido.detail);
  return lido.valor;
}

/**
 * Publica a composição comum como versão nova do código, na transação de quem chama. Conteúdo idêntico a uma versão já
 * publicada devolve essa versão sem gravar. Filha precisa ser comum e vigente na data; ciclo é recusado.
 */
export async function publicar(db: Cliente, nova: NovaComposicao): Promise<{ composicao: Composicao; nova: boolean }> {
  const tx = new ComposicoesComumTx(db as never);
  await tx.travar(nova.codigo);
  const existente = await tx.mesmoConteudo(nova);
  if (existente) return { composicao: existente, nova: false };
  return { composicao: await publicarVersao(tx, nova, []), nova: true };
}

export function lerArgumentos(argv: string[]): { arquivo: string; ensaio: boolean } {
  let lido;
  try {
    lido = parseArgs({ args: argv, allowPositionals: true, options: { ensaio: { type: "boolean", default: false } } });
  } catch (erro) {
    throw new ErroDeUso(`${USO}\n${erro instanceof Error ? erro.message : ""}`, 2);
  }
  const [arquivo, ...sobra] = lido.positionals;
  if (!arquivo || sobra.length) throw new ErroDeUso(USO, 2);
  return { arquivo, ensaio: lido.values.ensaio === true };
}

export async function lerArquivo(caminho: string): Promise<NovaComposicao> {
  const info = await stat(caminho).catch(() => null);
  if (!info?.isFile()) throw new ErroDeUso(`Arquivo não encontrado: ${caminho}`);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(caminho, "utf8"));
  } catch {
    throw new ErroDeUso(`JSON inválido: ${caminho}`);
  }
  return lerComposicao(json);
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

/** Entrada do comando `publicar-composicao`. Devolve o código de saída. */
export async function executar(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const escrever = (linha: string) => process.stdout.write(`${linha}\n`);
  try {
    const { arquivo, ensaio } = lerArgumentos(argv);
    const nova = await lerArquivo(arquivo);
    if (ensaio) {
      escrever(`ENSAIO (nada gravado): ${nova.codigo} válida, ${nova.itens.length} item(ns), vigente desde ${nova.vigente_desde}`);
      return 0;
    }
    const r = await emTransacao(lerConfigBanco(env), (db) => publicar(db, nova));
    const { codigo, versao, id } = r.composicao;
    escrever(r.nova ? `${codigo} versão ${versao} publicada no catálogo comum (id ${id})`
      : `${codigo}: conteúdo idêntico à versão ${versao} (id ${id}); nada gravado`);
    return 0;
  } catch (erro) {
    if (erro instanceof ErroDeUso) {
      process.stderr.write(`${erro.message}\n`);
      return erro.codigoSaida;
    }
    if (erro instanceof ComposicaoInvalida) {
      process.stderr.write(`Composição inválida, nada gravado:\n${problemas(erro.detail).map((p) => `  - ${p}`).join("\n")}\n`);
      return 1;
    }
    const seguro = semValores(erro);
    if (seguro instanceof ErroDoBanco) {
      const dica = seguro.codigo === PERMISSAO_NEGADA ? " (use o papel dono em DB_USER: o papel de runtime só lê o catálogo comum)" : "";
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
