import { Readable } from "node:stream";
import type { OnApplicationShutdown } from "@nestjs/common";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Config } from "../../../infra/config/config";
import type { Armazenamento } from "../application/arquivos.service";
import { EXPIRA_ENVIO_SEGUNDOS } from "../domain/arquivo";

const naoExiste = (erro: unknown) => {
  const { name, $metadata } = (erro ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };
  return name === "NotFound" || name === "NoSuchKey" || $metadata?.httpStatusCode === 404;
};

/**
 * S3 da empresa. `s3` confere objetos pela rede interna; `publico` só assina URLs que o navegador abre,
 * pelo endpoint público quando houver (MinIO local).
 */
export class ArmazenamentoS3 implements Armazenamento, OnApplicationShutdown {
  private readonly s3: S3Client;
  private readonly publico: S3Client;

  constructor(
    private readonly aws: Config["aws"],
    private readonly timeoutMs: number,
    s3EndpointPublico: Config["s3EndpointPublico"] = undefined,
  ) {
    const comum = { region: aws.region, maxAttempts: 1, requestChecksumCalculation: "WHEN_REQUIRED" as const };
    this.s3 = new S3Client({ ...comum, endpoint: aws.s3Endpoint, forcePathStyle: Boolean(aws.s3Endpoint) });
    const endpoint = s3EndpointPublico ?? aws.s3Endpoint;
    this.publico = new S3Client({ ...comum, endpoint, forcePathStyle: Boolean(endpoint) });
  }

  urlDeEnvio(chave: string, contentType: string | null) {
    return getSignedUrl(this.publico, new PutObjectCommand({
      Bucket: this.aws.bucket, Key: chave, ...(contentType && { ContentType: contentType }),
    }), { expiresIn: EXPIRA_ENVIO_SEGUNDOS, ...(contentType && { signableHeaders: new Set(["content-type"]) }) });
  }

  urlParaObjetoVerificado(chave: string, tamanho: number, checksum: string) {
    return getSignedUrl(this.publico, new PutObjectCommand({
      Bucket: this.aws.bucket, Key: chave, ContentLength: tamanho, ContentType: "application/octet-stream",
      ChecksumSHA256: checksum, IfNoneMatch: "*",
    }), {
      expiresIn: EXPIRA_ENVIO_SEGUNDOS,
      signableHeaders: new Set(["content-length", "content-type", "if-none-match"]),
      unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
    });
  }

  async lerObjetoLimitado(chave: string, limite: number) {
    try {
      const { Body, ContentLength } = await this.s3.send(new GetObjectCommand({ Bucket: this.aws.bucket, Key: chave }), {
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!(Body instanceof Readable)) throw new Error("O S3 não retornou um stream de leitura");
      try {
        if (ContentLength === undefined || ContentLength > limite) return null;
        const partes: Buffer[] = [];
        let total = 0;
        for await (const parte of Body) {
          const bytes = Buffer.from(parte as Uint8Array);
          total += bytes.length;
          if (total > limite) return null;
          partes.push(bytes);
        }
        return Buffer.concat(partes, total);
      } finally {
        Body.destroy();
      }
    } catch (erro) {
      if (naoExiste(erro)) return null;
      throw erro;
    }
  }

  urlDeLeitura(chave: string, expiraEmSegundos: number) {
    return getSignedUrl(this.publico, new GetObjectCommand({ Bucket: this.aws.bucket, Key: chave }), {
      expiresIn: expiraEmSegundos,
    });
  }

  async tamanho(chave: string) {
    try {
      const { ContentLength } = await this.s3.send(new HeadObjectCommand({ Bucket: this.aws.bucket, Key: chave }), {
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      });
      if (ContentLength === undefined) throw new Error("O S3 não informou o tamanho do objeto");
      return ContentLength;
    } catch (erro) {
      if (naoExiste(erro)) return null;
      throw erro;
    }
  }

  onApplicationShutdown() {
    this.s3.destroy();
    this.publico.destroy();
  }
}
