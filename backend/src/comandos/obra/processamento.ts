import { ProcessamentoIndisponivel } from "./erros";
import type { Linha, Valor } from "./planilha";

/** O serviço recusou a entrada (HTTP 422) com a mensagem do legado. */
export class ArquivoRecusado extends Error {}

/** O serviço cortou o conteúdo por limite (páginas, linhas ou caracteres): gravar assim seria importação parcial. */
export class LeituraTruncada extends Error {}

export interface ConfigProcessamento {
  url: string | undefined;
  timeoutMs: number;
  /** Padrão: `LIMITE_ARQUIVO_BYTES` (10 MB). */
  limiteBytes?: number;
}

export const LIMITE_ARQUIVO_BYTES = 10 * 1024 * 1024;
const MAX_RESPOSTA_BYTES = 16 * 1024 * 1024;
const MAX_DETALHE = 500;

export interface ParteDoDocumento {
  parte: number;
  pagina: number | null;
  aba: string | null;
  linha: number | null;
  texto: string;
}

export interface TabelaDoDocumento {
  pagina: number;
  indice: number;
  rotulo: string;
  linhas: { linha: number; celulas: (string | null)[] }[];
}

/** Resposta de `POST /v1/documento`: partes com a origem, tabelas de itens do PDF, páginas, metadados e se algum limite cortou o conteúdo. */
export interface DocumentoLido {
  metodo: string;
  paginas: number | null;
  metadados: Record<string, string>;
  partes: ParteDoDocumento[];
  tabelas: TabelaDoDocumento[];
  truncado: boolean;
}

export interface LeitorDeDocumento {
  documento(extensao: string, conteudo: Buffer): Promise<DocumentoLido>;
}

/** Resposta de `POST /v1/planilha` (`.xls`/`.xlsb`): abas com as linhas não vazias e as células já no tipo do `.xlsx`. */
export interface PlanilhaDoServico {
  metodo: string;
  abas: { nome: string; linhas: Linha[] }[];
  truncado: boolean;
}

export interface LeitorDePlanilha {
  planilha(extensao: string, conteudo: Buffer): Promise<PlanilhaDoServico>;
}

const FORA_DO_CONTRATO = "resposta fora do contrato";

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inteiro = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const inteiroOuNulo = (v: unknown): v is number | null => v === null || inteiro(v);
const textoOuNulo = (v: unknown): v is string | null => v === null || typeof v === "string";

/** Confere o corpo com o contrato do serviço; qualquer desvio é falha do serviço, nunca documento vazio. */
export function lerDocumento(corpo: unknown): DocumentoLido {
  if (!objeto(corpo) || typeof corpo.metodo !== "string" || typeof corpo.truncado !== "boolean") throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
  const { metodo, paginas, metadados, partes, tabelas, truncado } = corpo;
  if (!inteiroOuNulo(paginas) || !objeto(metadados) || !Array.isArray(partes) || !Array.isArray(tabelas)) throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
  if (!Object.values(metadados).every((v) => typeof v === "string")) throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
  const partesOk = partes.map((p: unknown) => {
    if (!objeto(p) || !inteiro(p.parte) || !inteiroOuNulo(p.pagina) || !textoOuNulo(p.aba) || !inteiroOuNulo(p.linha) || typeof p.texto !== "string") {
      throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
    }
    return { parte: p.parte, pagina: p.pagina, aba: p.aba, linha: p.linha, texto: p.texto };
  });
  const tabelasOk = tabelas.map((t: unknown) => {
    if (!objeto(t) || !inteiro(t.pagina) || !inteiro(t.indice) || typeof t.rotulo !== "string" || !Array.isArray(t.linhas)) {
      throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
    }
    const linhas = t.linhas.map((l: unknown) => {
      if (!objeto(l) || !inteiro(l.linha) || !Array.isArray(l.celulas) || !l.celulas.every(textoOuNulo)) throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
      return { linha: l.linha, celulas: l.celulas as (string | null)[] };
    });
    return { pagina: t.pagina, indice: t.indice, rotulo: t.rotulo, linhas };
  });
  return { metodo, paginas, metadados: metadados as Record<string, string>, partes: partesOk, tabelas: tabelasOk, truncado };
}

function valorDaCelula(v: unknown): Valor {
  if (v === null || typeof v === "boolean" || typeof v === "string") return v;
  if (objeto(v)) {
    if (v.tipo === "int" && typeof v.texto === "string" && /^-?\d+$/.test(v.texto)) return { tipo: "int", texto: v.texto };
    if (v.tipo === "float" && typeof v.valor === "number" && Number.isFinite(v.valor)) return { tipo: "float", valor: v.valor };
    if (v.tipo === "data" && typeof v.iso === "string" && v.iso) return { tipo: "data", iso: v.iso };
  }
  throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
}

/** Confere o corpo de `/v1/planilha` com o contrato; qualquer desvio é falha do serviço, nunca planilha vazia. */
export function lerPlanilhaDoServico(corpo: unknown): PlanilhaDoServico {
  if (!objeto(corpo) || typeof corpo.metodo !== "string" || typeof corpo.truncado !== "boolean" || !Array.isArray(corpo.abas)) {
    throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
  }
  const abas = corpo.abas.map((a: unknown) => {
    if (!objeto(a) || typeof a.nome !== "string" || !Array.isArray(a.linhas)) throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
    const linhas = a.linhas.map((l: unknown): Linha => {
      if (!objeto(l) || !inteiro(l.linha) || l.linha < 1 || !Array.isArray(l.celulas)) throw new ProcessamentoIndisponivel(FORA_DO_CONTRATO);
      return [l.linha, l.celulas.map(valorDaCelula)];
    });
    return { nome: a.nome, linhas };
  });
  return { metodo: corpo.metodo, abas, truncado: corpo.truncado };
}

/** Cliente de `POST /v1/documento` do serviço privado `workers/processamento`. Nada do arquivo vai a outro destino e nada é logado. */
export class ProcessamentoHttp implements LeitorDeDocumento, LeitorDePlanilha {
  constructor(private readonly config: ConfigProcessamento, private readonly http: typeof fetch = fetch) {}

  async documento(extensao: string, conteudo: Buffer): Promise<DocumentoLido> {
    return lerDocumento(await this.enviar("v1/documento", extensao, conteudo));
  }

  /** `.xls`/`.xlsb` com as células tipadas, pelo `POST /v1/planilha`. */
  async planilha(extensao: string, conteudo: Buffer): Promise<PlanilhaDoServico> {
    return lerPlanilhaDoServico(await this.enviar("v1/planilha", extensao, conteudo));
  }

  private async enviar(rota: string, extensao: string, conteudo: Buffer): Promise<unknown> {
    const { url, timeoutMs } = this.config;
    if (!url) throw new ProcessamentoIndisponivel("PROCESSAMENTO_URL não configurada");
    const limite = this.config.limiteBytes ?? LIMITE_ARQUIVO_BYTES;
    if (conteudo.length > limite) {
      throw new ArquivoRecusado(`arquivo maior que ${Math.round(limite / 1024 / 1024)} MB (limite do serviço de processamento)`);
    }
    const formulario = new FormData();
    formulario.append("arquivo", new Blob([new Uint8Array(conteudo)]), `arquivo${extensao}`);
    let resposta: Response;
    let bytes: Buffer;
    try {
      resposta = await this.http(new URL(rota, url), {
        method: "POST", body: formulario, signal: AbortSignal.timeout(timeoutMs), redirect: "error",
      });
      bytes = Buffer.from(await resposta.arrayBuffer());
    } catch (erro) {
      throw new ProcessamentoIndisponivel(erro instanceof Error && erro.name === "TimeoutError" ? "tempo esgotado" : "serviço inacessível");
    }
    if (bytes.length > MAX_RESPOSTA_BYTES) throw new ProcessamentoIndisponivel("resposta acima do limite");
    let corpo: unknown;
    try {
      corpo = JSON.parse(bytes.toString("utf8")) as unknown;
    } catch {
      corpo = null;
    }
    if (resposta.status === 422) {
      const detalhe = (corpo as { detail?: unknown } | null)?.detail;
      if (typeof detalhe === "string" && detalhe && detalhe.length <= MAX_DETALHE) throw new ArquivoRecusado(detalhe);
      throw new ProcessamentoIndisponivel("422 fora do contrato");
    }
    if (!resposta.ok) throw new ProcessamentoIndisponivel(`resposta inesperada (HTTP ${resposta.status})`);
    return corpo;
  }
}
