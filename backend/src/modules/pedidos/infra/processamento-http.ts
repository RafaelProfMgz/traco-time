import { logger } from "../../../infra/logging/log";
import {
  TIPOS_DE_AVISO, type AudioConvertido, type AvisoDeLeitura, type ConfigProcessamento, type LeituraDoArquivo, type PaginaLida,
  type Processamento,
} from "../application/portas";
import { MAX_BYTES_PCM } from "../domain/audio";
import { ArquivoInvalido, ProcessamentoIndisponivel } from "../domain/pedido";

/** O texto vem duas vezes quando o serviço separa as páginas (`texto` e `paginas`). */
const MAX_RESPOSTA_BYTES = 1_048_576;
/** Uma amostra além de 5 minutos de PCM: o bastante para a regra de domínio recusar o áudio longo. */
const MAX_PCM_BYTES = MAX_BYTES_PCM + 2;
const MAX_DETALHE = 500;
const MAX_PAGINA = 100_000;

const FORA_DO_CONTRATO = "resposta fora do contrato";

export class ProcessamentoHttp implements Processamento {
  constructor(private readonly config: ConfigProcessamento, private readonly http: typeof fetch = fetch) {}

  texto(extensao: string, conteudo: Buffer): Promise<LeituraDoArquivo> {
    return this.enviar("v1/texto", `arquivo${extensao}`, conteudo,
      async (resposta) => lerLeitura(lerJson(await lerBytes(resposta, MAX_RESPOSTA_BYTES))));
  }

  pcm(extensao: string, conteudo: Buffer): Promise<AudioConvertido> {
    return this.enviar("v1/audio/pcm", `audio${extensao}`, conteudo, async (resposta) => {
      const duracao = resposta.headers.get("x-duracao-segundos")?.trim() ?? "";
      const tipo = resposta.headers.get("content-type") ?? "";
      if (!/^\d+(?:\.\d+)?$/.test(duracao) || !tipo.startsWith("application/octet-stream")) return fora();
      const bytes = await lerBytes(resposta, MAX_PCM_BYTES, true);
      return { pcm: bytes, duracao_segundos: Number(duracao) };
    });
  }

  private async enviar<T>(
    caminho: string, nome: string, conteudo: Buffer, ler: (resposta: Response) => Promise<T>,
  ): Promise<T> {
    const { url } = this.config;
    if (!url) {
      logger.warn("Serviço de processamento sem configuração", "Pedidos");
      throw new ProcessamentoIndisponivel();
    }
    const formulario = new FormData();
    formulario.append("arquivo", new Blob([new Uint8Array(conteudo)]), nome);
    const inicio = performance.now();
    try {
      const resposta = await this.http(new URL(caminho, url), {
        method: "POST",
        body: formulario,
        signal: AbortSignal.timeout(this.config.timeoutTextoMs),
        redirect: "error",
      });
      if (resposta.status === 422) return recusar(lerJson(await lerBytes(resposta, MAX_RESPOSTA_BYTES)));
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
      return await ler(resposta);
    } catch (erro) {
      if (erro instanceof ArquivoInvalido) throw erro;
      logger.warn({
        message: "Falha ao consultar o serviço de processamento", caminho,
        motivo: erro instanceof Error ? (erro.name === "TimeoutError" ? "timeout" : erro.message) : "desconhecido",
        duration_ms: Math.round(performance.now() - inicio),
      }, "Pedidos");
      throw new ProcessamentoIndisponivel();
    }
  }
}

/** Corpo até `limite` bytes. Acima disso é falha do serviço, salvo no PCM (`longo`): aí o áudio passa de 5 minutos. */
async function lerBytes(resposta: Response, limite: number, longo = false): Promise<Buffer> {
  const bytes = Buffer.from(await resposta.arrayBuffer());
  if (bytes.length <= limite) return bytes;
  if (longo) return bytes.subarray(0, limite);
  throw new Error("resposta acima do limite");
}

function lerJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

function recusar(corpo: unknown): never {
  const detalhe = (corpo as { detail?: unknown } | null)?.detail;
  if (typeof detalhe === "string" && detalhe && detalhe.length <= MAX_DETALHE) throw new ArquivoInvalido(detalhe);
  throw new Error("422 fora do contrato");
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const pagina = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_PAGINA;
const fora = (): never => {
  throw new Error(FORA_DO_CONTRATO);
};

/** `paginas` e `avisos` ausentes (serviço anterior ao OCR) valem `null` e `[]`; presentes, são conferidos com o contrato. */
export function lerLeitura(corpo: unknown): LeituraDoArquivo {
  if (!objeto(corpo) || typeof corpo.texto !== "string") return fora();
  const { texto, paginas = null, avisos = [] } = corpo;
  if (paginas !== null && !Array.isArray(paginas)) return fora();
  if (!Array.isArray(avisos)) return fora();
  const lidas = paginas?.map((p: unknown): PaginaLida => {
    if (!objeto(p) || !pagina(p.numero) || typeof p.texto !== "string" || (p.fonte !== "nativo" && p.fonte !== "ocr")) return fora();
    if (p.confianca !== null && (typeof p.confianca !== "number" || !Number.isFinite(p.confianca))) return fora();
    return { numero: p.numero, texto: p.texto, fonte: p.fonte, confianca: p.confianca };
  }) ?? null;
  if (lidas && new Set(lidas.map(({ numero }) => numero)).size !== lidas.length) return fora();
  const avisosLidos = avisos.map((a: unknown): AvisoDeLeitura => {
    if (!objeto(a) || !(TIPOS_DE_AVISO as readonly unknown[]).includes(a.tipo)) return fora();
    if ((a.pagina !== null && !pagina(a.pagina)) || typeof a.mensagem !== "string") return fora();
    return { tipo: a.tipo as AvisoDeLeitura["tipo"], pagina: a.pagina, mensagem: a.mensagem.slice(0, MAX_DETALHE) };
  });
  return { texto, paginas: lidas, avisos: avisosLidos };
}
