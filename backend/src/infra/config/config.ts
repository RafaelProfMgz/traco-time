import { readFileSync } from "node:fs";
import { Segredo } from "./segredo";

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value?.trim()) throw new Error(`${name} é obrigatório`);
  return value;
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number) {
  const raw = env[name] ?? String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max) {
    throw new Error(`${name} deve ser um inteiro entre 1 e ${max}`);
  }
  return value;
}

export const LIMITE_CORPO_PADRAO_BYTES = 5 * 1024 * 1024;
const LIMITE_CORPO_MAXIMO_BYTES = 64 * 1024 * 1024;

export const MEILI_SEARCH_KEY_FILE = "/run/traco-meili/meili_search_key";
const MEILI_INDEX_PATTERN = /^[A-Za-z0-9_-]+$/;

function meiliSearchKey(env: NodeJS.ProcessEnv, keyFile: string) {
  let key = env.MEILI_SEARCH_KEY?.trim();
  if (!key) {
    try {
      key = readFileSync(keyFile, "utf8").trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error("Não foi possível ler o arquivo da chave de busca do Meilisearch");
      }
    }
  }
  if (!key) return undefined;
  if (/[\x00-\x1f\x7f]/.test(key)) throw new Error("MEILI_SEARCH_KEY contém caracteres inválidos");
  return key;
}

function httpUrl(value: string, name: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} exige uma URL HTTP ou HTTPS`);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${name} exige uma URL HTTP ou HTTPS sem credenciais`);
  }
  return url;
}

const REGIAO_AWS = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
const BEDROCK_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

function urlBase(value: string | undefined, name: string) {
  if (!value?.trim()) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${name} exige uma URL HTTP ou HTTPS`);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} exige uma URL HTTP ou HTTPS sem credenciais, consulta ou fragmento`);
  }
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}

function textoOpcional(env: NodeJS.ProcessEnv, name: string, fallback: string, pattern: RegExp) {
  const value = env[name]?.trim() || fallback;
  if (!pattern.test(value)) throw new Error(`${name} tem formato inválido`);
  return value;
}

function segredoOpcional(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (/[\x00-\x20\x7f]/.test(value)) throw new Error(`${name} contém caracteres inválidos`);
  return new Segredo(value);
}

const UID_FIREBASE = /^[A-Za-z0-9_-]{1,128}$/;
const INSTANCIA_EC2 = /^i-[0-9a-f]{8,17}$/;
const NOME_SERVICO_AWS = /^[\w ().&/-]{2,100}$/;
const VALOR_USD = /^\d{1,9}(?:\.\d{1,2})?$/;
const REGIAO_DE_CUSTO = /^(?:global|[a-z]{2}(?:-[a-z]+)+-\d+)$/;
const TAG_DE_CUSTO = /^([\w.:/+@-]{1,128})=([\w.:/+@ -]{1,256})$/;

function tagDeCusto(env: NodeJS.ProcessEnv) {
  const valor = env.CUSTO_TAG?.trim();
  if (!valor) return undefined;
  const achado = TAG_DE_CUSTO.exec(valor);
  if (!achado) throw new Error("CUSTO_TAG deve ser chave=valor, como projeto=traco");
  return { chave: achado[1], valor: achado[2] };
}

function lista(env: NodeJS.ProcessEnv, name: string, pattern: RegExp) {
  const itens = (env[name] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  for (const item of itens) if (!pattern.test(item)) throw new Error(`${name} tem um item com formato inválido`);
  return [...new Set(itens)];
}

function opcional(env: NodeJS.ProcessEnv, name: string, pattern: RegExp) {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (!pattern.test(value)) throw new Error(`${name} tem formato inválido`);
  return value;
}

/** Central administrativa: quem abre, o que entra no custo e o que é monitorado. */
function readAdmin(env: NodeJS.ProcessEnv) {
  const accessKeyId = segredoOpcional(env, "ADMIN_AWS_ACCESS_KEY_ID");
  const secretAccessKey = segredoOpcional(env, "ADMIN_AWS_SECRET_ACCESS_KEY");
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error("ADMIN_AWS_ACCESS_KEY_ID e ADMIN_AWS_SECRET_ACCESS_KEY vão juntas");
  }
  // Sem chave própria, a central usa a chave IAM do Bedrock (BEDROCK_AWS_*), que na EC2 é a única que a API tem.
  const bedrockId = segredoOpcional(env, "BEDROCK_AWS_ACCESS_KEY_ID");
  const bedrockSecret = segredoOpcional(env, "BEDROCK_AWS_SECRET_ACCESS_KEY");
  const credenciais = accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey, origem: "admin" as const }
    : bedrockId && bedrockSecret ? { accessKeyId: bedrockId, secretAccessKey: bedrockSecret, origem: "bedrock" as const }
      : undefined;
  return {
    /** Chave para Cost Explorer e CloudWatch onde não há role IAM, como a EC2. Sem ela, vale a cadeia padrão do SDK. */
    credenciais,
    uids: lista(env, "ADMIN_PLATAFORMA_UIDS", UID_FIREBASE),
    servicosDeCusto: lista(env, "CUSTO_SERVICOS", NOME_SERVICO_AWS),
    regioesDeCusto: lista(env, "CUSTO_REGIOES", REGIAO_DE_CUSTO),
    tagDeCusto: tagDeCusto(env),
    orcamentoMensalUsd: opcional(env, "CUSTO_ORCAMENTO_MENSAL_USD", VALOR_USD),
    custoCacheMinutos: integer(env, "CUSTO_CACHE_MINUTOS", 360, 1440),
    instanciaEc2: opcional(env, "MONITOR_EC2_INSTANCIA", INSTANCIA_EC2),
  };
}

export function readConfig(env = process.env, searchKeyFile = MEILI_SEARCH_KEY_FILE) {
  const environment = required(env, "APP_ENV");
  if (!["local", "hml", "production"].includes(environment)) {
    throw new Error("APP_ENV deve ser local, hml ou production");
  }
  const emulatorHost = env.FIREBASE_AUTH_EMULATOR_HOST;
  if (emulatorHost !== undefined && environment !== "local") {
    throw new Error("FIREBASE_AUTH_EMULATOR_HOST exige APP_ENV=local");
  }
  const projectId = environment === "local" ? env.FIREBASE_PROJECT_ID ?? "demo-traco" :
    required(env, "FIREBASE_PROJECT_ID");
  if (environment === "local" && (projectId !== "demo-traco" ||
    !emulatorHost || !/^[\w.-]+:[1-9]\d{0,4}$/.test(emulatorHost) ||
    Number(emulatorHost.split(":")[1]) > 65535)) {
    throw new Error("APP_ENV=local exige demo-traco e FIREBASE_AUTH_EMULATOR_HOST no formato host:porta");
  }
  const user = required(env, "DB_APP_USER");
  if (user === env.DB_USER || user === "postgres") {
    throw new Error("DB_APP_USER exige um papel de runtime separado");
  }
  const corsOrigins = (env.CORS_ORIGINS ?? "http://localhost:3000")
    .split(",").map((origin) => origin.trim()).filter(Boolean).map((origin) => {
      const url = httpUrl(origin, "CORS_ORIGINS");
      if (url.origin !== origin) throw new Error("CORS_ORIGINS exige origens exatas");
      return origin;
    });
  const optionalUrl = (name: string) => env[name] ? httpUrl(env[name], name).href : undefined;
  const meiliIndexPrefix = env.MEILI_INDEX ?? "traco_itens";
  if (!MEILI_INDEX_PATTERN.test(meiliIndexPrefix)) {
    throw new Error("MEILI_INDEX aceita apenas letras, números, _ e -");
  }
  return {
    port: integer(env, "PORT", 8000, 65535),
    timeout: integer(env, "DEPENDENCY_TIMEOUT_MS", 1500, 30000),
    corsOrigins,
    httpMaxCorpoBytes: integer(env, "HTTP_MAX_CORPO_BYTES", LIMITE_CORPO_PADRAO_BYTES, LIMITE_CORPO_MAXIMO_BYTES),
    database: {
      host: required(env, "DB_HOST"),
      port: integer(env, "DB_PORT", 5432, 65535),
      database: required(env, "DB_NAME"),
      user,
      password: required(env, "DB_APP_PASSWORD"),
      max: integer(env, "DB_POOL_MAX", 5, 100),
    },
    firebase: {
      projectId, emulatorHost, credentials: env.FIREBASE_CREDENTIALS_JSON,
      checkRevoked: !/^(false|0|off|no)$/i.test(env.FIREBASE_CHECK_REVOKED ?? ""),
    },
    aws: {
      region: env.AWS_REGION ?? "us-east-1",
      bucket: env.S3_BUCKET ?? "traco-documentos",
      s3Endpoint: optionalUrl("S3_ENDPOINT_URL"),
      queueUrl: optionalUrl("SQS_QUEUE_URL"),
      sqsEndpoint: optionalUrl("SQS_ENDPOINT_URL"),
    },
    meiliUrl: optionalUrl("MEILI_URL"),
    meiliSearchKey: meiliSearchKey(env, searchKeyFile),
    meiliIndexPrefix,
    meiliTimeoutMs: integer(env, "MEILI_TIMEOUT_MS", 5000, 30000),
    similaridadeUrl: urlBase(env.SIMILARIDADE_URL, "SIMILARIDADE_URL"),
    similaridadeTimeoutMs: integer(env, "SIMILARIDADE_TIMEOUT_MS", 5000, 60000),
    similaridadeMaxCorpoBytes: integer(env, "SIMILARIDADE_MAX_CORPO_BYTES", 1_048_576, 16_777_216),
    similaridadeMaxRespostaBytes: integer(env, "SIMILARIDADE_MAX_RESPOSTA_BYTES", 262_144, 16_777_216),
    processamentoUrl: urlBase(env.PROCESSAMENTO_URL, "PROCESSAMENTO_URL"),
    processamentoTimeoutMs: integer(env, "PROCESSAMENTO_TIMEOUT_MS", 30_000, 1_800_000),
    /** Limite dos arquivos que os comandos de importação mandam ao processamento (o serviço precisa do mesmo limite). */
    processamentoLimiteMb: integer(env, "PROCESSAMENTO_LIMITE_MB", 10, 512),
    s3EndpointPublico: optionalUrl("S3_ENDPOINT_PUBLICO"),
    bedrockModelo: textoOpcional(env, "BEDROCK_MODELO", "us.amazon.nova-2-lite-v1:0", BEDROCK_MODELO),
    bedrockRegion: textoOpcional(env, "BEDROCK_REGION", "us-east-1", REGIAO_AWS),
    bedrockAccessKeyId: segredoOpcional(env, "BEDROCK_AWS_ACCESS_KEY_ID"),
    bedrockSecretAccessKey: segredoOpcional(env, "BEDROCK_AWS_SECRET_ACCESS_KEY"),
    bedrockApiKey: segredoOpcional(env, "AWS_BEDROCK_KEY"),
    transcribeRegion: textoOpcional(env, "TRANSCRIBE_REGION", env.AWS_REGION?.trim() || env.BEDROCK_REGION?.trim() || "us-east-1", REGIAO_AWS),
    transcribeTimeoutMs: integer(env, "TRANSCRIBE_TIMEOUT_MS", 330_000, 345_000),
    admin: readAdmin(env),
  };
}

export type Config = ReturnType<typeof readConfig>;
export const CONFIG = Symbol("CONFIG");
