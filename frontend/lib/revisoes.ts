import { ApiErro, chamarApi, consultarAcervo, obterArquivo } from "@/lib/api";
import type { ServicoCalculado } from "@/lib/calculo";
import type { Cobertura, EstadoCobertura } from "@/lib/cobertura";
import { lerNumero } from "@/lib/formato";

export type EstadoDaRevisao = "preliminar" | "aprovada";

export type LinhaDaRevisao = {
  ordem: number;
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
  preco_unitario: string | null;
  custo?: string | null;
  fonte?: string | null;
  vigencia?: string | null;
};

export type PendenciaDaRevisao = { tipo: string; mensagem: string; linha?: number | string | null };

type CamposDaRevisao = {
  id: string;
  numero: number;
  estado: EstadoDaRevisao;
  criada_em: string;
  responsavel: { id: string; nome: string | null };
  data_base: string | null;
  cobertura: { estado: EstadoCobertura; itens_precificados: number; itens_pendentes: number };
  custo_direto: string | null;
  custo_direto_conhecido: string | null;
  bdi_pct: string | null;
  preco_final: string | null;
};

/** Item de `GET /orcamentos/{id}/revisoes`: sem linhas, com a contagem de pendências. */
export type RevisaoOrcamentoResumo = CamposDaRevisao & { n_pendencias: number };

export type RevisaoOrcamento = CamposDaRevisao & {
  orcamento_id: string;
  rascunho_versao?: string;
  escopo: string | null;
  exclusoes: string | null;
  premissas: string | null;
  linhas: LinhaDaRevisao[];
  servicos: ServicoCalculado[];
  pendencias: PendenciaDaRevisao[];
};

export type PedidoDeRevisao = {
  chave_idempotencia: string;
  estado: EstadoDaRevisao;
  escopo?: string;
  exclusoes?: string;
  premissas?: string;
  bdi_pct?: string;
  servicos?: ServicoCalculado[];
  /** Hex de 64 caracteres lido da ficha; sem ele o servidor não confere se o rascunho mudou. */
  rascunho_versao?: string;
};

export type FormatoDaPlanilha = "xlsx" | "csv";

export const ROTULOS_DO_ESTADO: Record<EstadoDaRevisao, string> = {
  preliminar: "Preliminar",
  aprovada: "Revisão técnica aprovada",
};

export const MAXIMO_TEXTO_DA_REVISAO = 5000;
export const MAXIMO_BDI = 100;

/** Cobertura gravada na revisão no formato da função central (B3), para usar os mesmos rótulos do rascunho. */
export function coberturaDaRevisao(r: Pick<RevisaoOrcamento, "cobertura" | "custo_direto" | "custo_direto_conhecido">): Cobertura {
  const { estado, itens_precificados: precificados, itens_pendentes: pendentes } = r.cobertura;
  const valor = estado === "sem_preco" ? null : estado === "completo" ? (r.custo_direto ?? r.custo_direto_conhecido) : r.custo_direto_conhecido;
  return { estado, precificados, pendentes, valor };
}

/** BDI digitado ("25", "22,5") no texto decimal do contrato; vazio = sem BDI. Fora de 0 a 100 é inválido. */
export function lerBdi(texto: string): { bdi: string | null } | { erro: string } {
  if (!texto.trim()) return { bdi: null };
  const numero = lerNumero(texto.replace("%", ""));
  if (numero === null || numero > MAXIMO_BDI) return { erro: `Informe o BDI em porcentagem, de 0 a ${MAXIMO_BDI} (ex.: 22,5).` };
  return { bdi: String(Math.round(numero * 100) / 100) };
}

/** Corpo do POST: textos vazios não vão, para o servidor não gravar string vazia no lugar de ausência. */
export function pedidoDeRevisao(dados: {
  chave: string;
  estado: EstadoDaRevisao;
  escopo: string;
  exclusoes: string;
  premissas: string;
  bdi: string | null;
  servicos?: ServicoCalculado[];
  rascunhoVersao?: string | null;
}): PedidoDeRevisao {
  const texto = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    chave_idempotencia: dados.chave,
    estado: dados.estado,
    ...(texto(dados.escopo) ? { escopo: texto(dados.escopo) } : {}),
    ...(texto(dados.exclusoes) ? { exclusoes: texto(dados.exclusoes) } : {}),
    ...(texto(dados.premissas) ? { premissas: texto(dados.premissas) } : {}),
    ...(dados.bdi !== null ? { bdi_pct: dados.bdi } : {}),
    ...(dados.servicos?.length ? { servicos: dados.servicos } : {}),
    ...(dados.rascunhoVersao ? { rascunho_versao: dados.rascunhoVersao } : {}),
  };
}

export function resumoDaRevisao(r: RevisaoOrcamento): RevisaoOrcamentoResumo {
  const { id, numero, estado, criada_em, responsavel, data_base, cobertura, custo_direto, custo_direto_conhecido, bdi_pct, preco_final } = r;
  return { id, numero, estado, criada_em, responsavel, data_base, cobertura, custo_direto, custo_direto_conhecido, bdi_pct, preco_final, n_pendencias: r.pendencias.length };
}

export function nomeDaPlanilha(codigo: string, numero: number, formato: FormatoDaPlanilha) {
  return `${codigo.replace(/[^\w.-]+/g, "-")}-revisao-${numero}.${formato}`;
}

const caminho = (orcamento: string) => `/orcamentos/${encodeURIComponent(orcamento)}/revisoes`;

export async function listarRevisoes(empresa: string, orcamento: string, signal?: AbortSignal): Promise<RevisaoOrcamentoResumo[]> {
  const r = await consultarAcervo<RevisaoOrcamentoResumo[] | { revisoes: RevisaoOrcamentoResumo[] }>(empresa, caminho(orcamento), signal);
  const lista = Array.isArray(r) ? r : (r.revisoes ?? []);
  return [...lista].sort((a, b) => b.numero - a.numero);
}

export function obterRevisao(empresa: string, orcamento: string, numero: number, signal?: AbortSignal) {
  return consultarAcervo<RevisaoOrcamento>(empresa, `${caminho(orcamento)}/${numero}`, signal);
}

export class RascunhoMudou extends Error {}

export async function emitirRevisao(empresa: string, orcamento: string, pedido: PedidoDeRevisao): Promise<RevisaoOrcamento> {
  try {
    return await chamarApi<RevisaoOrcamento>(empresa, caminho(orcamento), "POST", pedido);
  } catch (erro) {
    if (erro instanceof ApiErro && erro.status === 409) {
      throw new RascunhoMudou("O rascunho mudou enquanto a revisão era emitida. Recarregue a página, confira as mudanças e emita de novo.");
    }
    throw erro;
  }
}

export function baixarPlanilhaDaRevisao(empresa: string, orcamento: string, numero: number, formato: FormatoDaPlanilha) {
  return obterArquivo(empresa, `${caminho(orcamento)}/${numero}/planilha?formato=${formato}`);
}

const CHAVE_SERVICOS = "traco:servicos:";

/** Serviços calculados no Planejar e levados a este orçamento, para a emissão guardar a memória de cálculo. */
export function guardarServicosDoOrcamento(orcamento: string, geracao: string, servicos: ServicoCalculado[]) {
  try {
    sessionStorage.setItem(`${CHAVE_SERVICOS}${orcamento}`, JSON.stringify({ geracao, servicos }));
  } catch {
    // Sem armazenamento, a revisão sai só com as linhas do rascunho.
  }
}

export function lerServicosDoOrcamento(orcamento: string): ServicoCalculado[] {
  try {
    const bruto = sessionStorage.getItem(`${CHAVE_SERVICOS}${orcamento}`);
    return bruto ? ((JSON.parse(bruto) as { servicos?: ServicoCalculado[] }).servicos ?? []) : [];
  } catch {
    return [];
  }
}
