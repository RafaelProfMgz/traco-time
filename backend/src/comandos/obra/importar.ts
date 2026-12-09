import { readFileSync, statSync } from "node:fs";
import {
  buscarDocumentoPorHash, chaveDeArquivoExistente, contarDaObra, criarDocumento, empresaVisivel, inserirItens, inserirLinhasBrutas,
  marcarDocumento, obterObra, vincularDocumentoObra, type IdentidadeObra, type Transacoes,
} from "./banco";
import { EXT_PLANILHA, disciplinaDoCaminho, extensaoMinuscula, listarArquivos, revisaoDoNome, sha256DoArquivo, type ArquivoDaObra } from "./arquivos";
import { ErroDoBanco, ehErroDoPg } from "../erro-banco";
import { ErroDeUso, descreverErro } from "./erros";
import {
  LINHAS_BRUTAS_MAX, extrairItens, jsonDaLinha, linhaBruta, type Item, type Linha,
} from "./planilha";
import { cortar, tamanho } from "./texto";
import { abasDoXlsx } from "./xlsx";
import { LeituraTruncada, type LeitorDePlanilha } from "./processamento";

export interface OpcoesImportacao extends IdentidadeObra {
  pasta: string;
  empresaId?: string;
  criarEmpresa?: string;
  nomeObra: string;
  dryRun: boolean;
}

export interface Resumo {
  arquivos: number;
  documentosNovos: number;
  duplicados: [string, string][];
  planilhasLidas: number;
  /** Itens de planilha da obra, contados no banco ao final. */
  itens: number;
  linhasBrutas: number;
  planilhasSemItens: number;
  erros: string[];
}

export interface DependenciasImportacao {
  transacoes?: Transacoes;
  empresas?: { obterOuCriar(nome: string): Promise<string> };
  log?: (mensagem: string) => void;
  /** Serviço de processamento: lê `.xls` e `.xlsb`, que o comando não lê sozinho. */
  planilhas?: LeitorDePlanilha;
}

const ABA_MAX = 120;
const S3_KEY_MAX = 512;
const NOME_MAX = 255;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class FormatoNaoSuportado extends Error {}

export interface PlanilhaLida {
  itens: { aba: string; item: Item }[];
  brutas: { aba: string; linha: number; valores: string }[];
}

/** `.xls` e `.xlsb` vão ao serviço de processamento, que devolve as células com o mesmo tipo do `.xlsx`. */
const EXT_DO_SERVICO = new Set([".xls", ".xlsb"]);

/** Itens reconhecidos e linhas brutas das abas sem itens, cada um com a aba. */
export async function lerPlanilha(caminho: string, planilhas?: LeitorDePlanilha): Promise<PlanilhaLida> {
  const ext = extensaoMinuscula(caminho);
  if (!EXT_DO_SERVICO.has(ext)) {
    return dasAbas([...abasDoXlsx(readFileSync(caminho))].map(({ nome, linhas }) => ({ nome, linhas: [...linhas] })));
  }
  if (!planilhas) throw new FormatoNaoSuportado(`formato ${ext} precisa do serviço de processamento (PROCESSAMENTO_URL)`);
  const lida = await planilhas.planilha(ext, readFileSync(caminho));
  if (lida.truncado) throw new LeituraTruncada("o serviço de processamento cortou a planilha por limite de células; nada foi gravado");
  return dasAbas(lida.abas);
}

function dasAbas(abas: { nome: string; linhas: Linha[] }[]): PlanilhaLida {
  const resultado: PlanilhaLida = { itens: [], brutas: [] };
  for (const { nome, linhas: todas } of abas) {
    const aba = cortar(nome, ABA_MAX);
    const daAba = [...extrairItens(todas)];
    if (daAba.length) {
      resultado.itens.push(...daAba.map((item) => ({ aba, item })));
      continue;
    }
    for (const [numeroLinha, valores] of todas.slice(0, LINHAS_BRUTAS_MAX)) {
      const bruta = linhaBruta(valores);
      if (bruta) resultado.brutas.push({ aba, linha: numeroLinha, valores: jsonDaLinha(bruta) });
    }
  }
  return resultado;
}

function validar(opcoes: OpcoesImportacao) {
  if (opcoes.empresaId && !UUID.test(opcoes.empresaId)) throw new ErroDeUso(`Empresa ${opcoes.empresaId} não existe.`);
  if (!opcoes.dryRun && !opcoes.empresaId && !opcoes.criarEmpresa) {
    throw new ErroDeUso("Informe --empresa-id ou --criar-empresa (ou use --dry-run).");
  }
}

export async function importar(opcoes: OpcoesImportacao, deps: DependenciasImportacao = {}): Promise<Resumo> {
  validar(opcoes);
  const log = deps.log ?? (() => undefined);
  const resumo: Resumo = {
    arquivos: 0, documentosNovos: 0, duplicados: [], planilhasLidas: 0, itens: 0, linhasBrutas: 0, planilhasSemItens: 0, erros: [],
  };
  const arquivos = listarArquivos(opcoes.pasta);
  resumo.arquivos = arquivos.length;
  const vistos = new Map<string, string>();

  let empresaId = "";
  let obraId = 0;
  const { transacoes } = deps;
  if (!opcoes.dryRun) {
    if (!transacoes) throw new Error("Banco de dados não configurado");
    empresaId = await resolverEmpresa(opcoes, deps, transacoes);
    obraId = await transacoes.transacao(empresaId, (c) => obterObra(c, empresaId, opcoes.nomeObra, opcoes));
  }

  for (const [indice, arquivo] of arquivos.entries()) {
    const n = indice + 1;
    const sha = await sha256DoArquivo(arquivo.caminho);
    const igual = vistos.get(sha);
    if (igual !== undefined) {
      resumo.duplicados.push([arquivo.relativo, igual]);
      continue;
    }
    vistos.set(sha, arquivo.relativo);
    const ePlanilha = EXT_PLANILHA.has(extensaoMinuscula(arquivo.nome));

    let documentoId: number | null = null;
    if (transacoes) {
      const resultado = await catalogar(transacoes, empresaId, obraId, arquivo, sha);
      if (resultado === "longo") {
        resumo.erros.push(`${arquivo.relativo}: caminho longo demais, não importado`);
        continue;
      }
      documentoId = resultado.id;
      if (resultado.novo) resumo.documentosNovos++;
    }

    if (!ePlanilha) continue;
    resumo.planilhasLidas++;
    let lida: PlanilhaLida;
    try {
      lida = await lerPlanilha(arquivo.caminho, deps.planilhas);
    } catch (erro) {
      resumo.erros.push(`${arquivo.relativo}: ${descreverErro(erro)}`);
      if (transacoes && documentoId !== null) {
        const id = documentoId;
        await transacoes.transacao(empresaId, (c) => marcarDocumento(c, id, "erro"));
      }
      continue;
    }

    if (!lida.itens.length) resumo.planilhasSemItens++;
    log(`[${n}/${arquivos.length}] ${arquivo.relativo}: ${lida.itens.length} itens, ${lida.brutas.length} linhas brutas`);
    if (!transacoes || documentoId === null) {
      resumo.itens += lida.itens.length;
      resumo.linhasBrutas += lida.brutas.length;
      continue;
    }
    const origem = { empresaId, obraId, documentoId };
    try {
      await transacoes.transacao(empresaId, async (c) => {
        await inserirItens(c, origem, lida.itens);
        await inserirLinhasBrutas(c, origem, lida.brutas);
        await marcarDocumento(c, origem.documentoId, "concluido");
      });
    } catch (erro) {
      // Só erro do servidor Postgres vira erro do arquivo; falha de conexão segue para o comando.
      if (!(erro instanceof ErroDoBanco) && !ehErroDoPg(erro)) throw erro;
      resumo.erros.push(`${arquivo.relativo}: ${descreverErro(erro)}`);
      await transacoes.transacao(empresaId, (c) => marcarDocumento(c, origem.documentoId, "erro"));
    }
  }

  if (transacoes) {
    const totais = await transacoes.transacao(empresaId, (c) => contarDaObra(c, obraId));
    resumo.itens = totais.itens;
    resumo.linhasBrutas = totais.linhasBrutas;
  }
  return resumo;
}

async function resolverEmpresa(opcoes: OpcoesImportacao, deps: DependenciasImportacao, transacoes: Transacoes): Promise<string> {
  if (opcoes.empresaId) {
    const id = opcoes.empresaId;
    if (!(await transacoes.transacao(id, (c) => empresaVisivel(c, id)))) throw new ErroDeUso(`Empresa ${id} não existe.`);
    return id;
  }
  if (!deps.empresas) {
    throw new ErroDeUso(
      "--criar-empresa procura a empresa pelo nome em todas as empresas e exige DB_USER e DB_PASSWORD (papel dono do banco). Use --empresa-id com o papel de runtime.",
    );
  }
  return deps.empresas.obterOuCriar(opcoes.criarEmpresa as string);
}

/** Cada obra tem seu próprio documento e revisão. O objeto original pode ser compartilhado. */
async function catalogar(
  transacoes: Transacoes, empresaId: string, obraId: number, arquivo: ArquivoDaObra, sha: string,
): Promise<{ id: number; novo: boolean } | "longo"> {
  return transacoes.transacao(empresaId, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':arquivo:' || $2::text, 0))", [empresaId, sha]);
    const existente = await buscarDocumentoPorHash(c, empresaId, sha, obraId);
    if (existente !== null) {
      await vincularDocumentoObra(c, empresaId, existente, obraId);
      return { id: existente, novo: false };
    }
    const s3Key = await chaveDeArquivoExistente(c, empresaId, sha) ?? `local/${empresaId}/obra-${obraId}/${arquivo.relativo}`;
    if (tamanho(s3Key) > S3_KEY_MAX || tamanho(arquivo.nome) > NOME_MAX) return "longo" as const;
    const id = await criarDocumento(c, {
      empresaId,
      obraId,
      nomeArquivo: arquivo.nome,
      caminhoRelativo: arquivo.relativo,
      extensao: cortar(extensaoMinuscula(arquivo.nome).replace(/^\./, ""), 10) || null,
      tamanhoBytes: statSync(arquivo.caminho).size,
      disciplina: disciplinaDoCaminho(arquivo.relativo),
      revisao: revisaoDoNome(arquivo.nome),
      s3Key,
      sha256: sha,
    });
    const documentoId = id ?? await buscarDocumentoPorHash(c, empresaId, sha, obraId);
    if (documentoId === null) throw new Error("Documento não encontrado após catalogação");
    await vincularDocumentoObra(c, empresaId, documentoId, obraId);
    return { id: documentoId, novo: id !== null };
  });
}

/** 1 se algum arquivo deu erro (leitura, formato sem leitor ou banco), 0 caso contrário. */
export function codigoDeSaida(r: Pick<Resumo, "erros">): number {
  return r.erros.length ? 1 : 0;
}

export function resumoImportacao(r: Resumo, dryRun: boolean): string {
  const linhas = [
    `\n${dryRun ? "DRY-RUN: " : ""}arquivos: ${r.arquivos} | documentos novos: ${r.documentosNovos} | duplicados por conteúdo: ${r.duplicados.length}`,
    `planilhas lidas: ${r.planilhasLidas} (sem itens reconhecidos: ${r.planilhasSemItens}) | itens de planilha: ${r.itens} | linhas brutas: ${r.linhasBrutas} | erros: ${r.erros.length}`,
    ...r.erros.map((e) => `  erro: ${e}`),
  ];
  return linhas.join("\n");
}
