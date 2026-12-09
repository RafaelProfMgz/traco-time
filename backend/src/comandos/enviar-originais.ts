import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { logger } from "../infra/logging/log";
import { abrirAmbiente } from "./obra/ambiente";
import { ErroDeUso } from "./obra/erros";
import { executar } from "./obra/executar";
import { enviarOriginais, resumoEnvio, type Objetos } from "./obra/enviar";

const USO = `Uso: enviar-originais <pasta da obra> --empresa-id UUID --obra-id N

Envia ao armazenamento (S3_BUCKET; MinIO no ambiente local) os originais da obra ainda com chave local/,
conferindo o SHA-256, e troca a chave no banco. Repetir não reenvia nada.`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function argumentos(argv: string[]) {
  if (argv.includes("--ajuda") || argv.includes("-h")) return "ajuda" as const;
  const valor = (nome: string) => {
    const i = argv.indexOf(nome);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const pasta = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
  const empresaId = valor("--empresa-id");
  const obraId = Number(valor("--obra-id"));
  if (!pasta || !empresaId || !UUID.test(empresaId) || !Number.isInteger(obraId) || obraId < 1) throw new ErroDeUso(USO);
  return { pasta, empresaId, obraId };
}

function objetosS3(aws: { region: string; bucket: string; s3Endpoint?: string }): Objetos & { encerrar(): void } {
  const s3 = new S3Client({ region: aws.region, endpoint: aws.s3Endpoint, forcePathStyle: Boolean(aws.s3Endpoint), maxAttempts: 3 });
  return {
    async tamanho(chave) {
      try {
        const { ContentLength } = await s3.send(new HeadObjectCommand({ Bucket: aws.bucket, Key: chave }));
        return ContentLength ?? null;
      } catch (erro) {
        const { name, $metadata } = (erro ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (name === "NotFound" || name === "NoSuchKey" || $metadata?.httpStatusCode === 404) return null;
        throw erro;
      }
    },
    async enviar(chave, corpo, sha256Base64) {
      await s3.send(new PutObjectCommand({
        Bucket: aws.bucket, Key: chave, Body: corpo, ChecksumSHA256: sha256Base64, ContentType: "application/octet-stream",
      }));
    },
    encerrar: () => s3.destroy(),
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  await executar("EnviarOriginais", USO, async () => {
    const args = argumentos(argv);
    if (args === "ajuda") {
      console.log(USO);
      return;
    }
    const ambiente = abrirAmbiente();
    const objetos = objetosS3(ambiente.config.aws);
    try {
      const resumo = await enviarOriginais(args, {
        transacoes: ambiente.transacoes, objetos, log: (m) => logger.log(m, "EnviarOriginais"),
      });
      console.log(resumoEnvio(resumo));
      return resumo.erros.length ? 1 : 0;
    } finally {
      objetos.encerrar();
      await ambiente.encerrar();
    }
  });
}

if (require.main === module) void main();
