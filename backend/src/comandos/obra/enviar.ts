import { readFileSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import type { Cliente, Transacoes } from "./banco";
import { sha256DoArquivo } from "./arquivos";
import { descreverErro } from "./erros";

/** Armazenamento de objetos (MinIO local ou S3): só o que o envio dos originais usa. */
export interface Objetos {
  /** Tamanho do objeto, ou null se ele não existe. */
  tamanho(chave: string): Promise<number | null>;
  /** Grava o objeto conferindo o SHA-256 no servidor (base64). */
  enviar(chave: string, corpo: Buffer, sha256Base64: string): Promise<void>;
}

export interface OpcoesEnvio {
  pasta: string;
  empresaId: string;
  obraId: number;
}

export interface ResumoEnvio {
  pendentes: number;
  enviados: number;
  jaNoArmazenamento: number;
  erros: string[];
}

interface Pendente {
  id: number;
  caminhoRelativo: string;
  sha256: string;
  extensao: string | null;
  s3Key: string;
}

/** Mesma chave da importação pela API: por conteúdo, então o mesmo arquivo em duas obras vira um objeto só. */
export const chaveDoOriginal = (empresaId: string, sha256: string, extensao: string | null) =>
  `empresas/${empresaId}/importacoes-obra/${sha256}.${(extensao || "bin").toLowerCase()}`;

async function pendentes(c: Cliente, obraId: number): Promise<Pendente[]> {
  const r = await c.query(
    `SELECT id, caminho_relativo, sha256, extensao, s3_key FROM documento
     WHERE obra_id = $1 AND s3_key LIKE 'local/%' AND caminho_relativo IS NOT NULL ORDER BY id`,
    [obraId],
  );
  return r.rows.map((l) => ({
    id: l.id as number, caminhoRelativo: l.caminho_relativo as string, sha256: l.sha256 as string,
    extensao: l.extensao as string | null, s3Key: l.s3_key as string,
  }));
}

/**
 * Troca a chave `local/` pelo objeto já gravado. Documento lido (`metadados.leitura`) e ainda `na_fila` passa a `concluido`;
 * `erro`, `concluido` e os não lidos mantêm o status. A linha antiga de `documento_arquivo` fica (o papel de runtime não apaga).
 */
async function registrar(c: Cliente, empresaId: string, doc: Pendente, chave: string): Promise<void> {
  await c.query(
    "INSERT INTO documento_arquivo (s3_key, empresa_id, sha256) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [chave, empresaId, doc.sha256],
  );
  await c.query(
    `UPDATE documento SET s3_key = $2, atualizado_em = now(),
       status = CASE WHEN status = 'na_fila' AND (metadados -> 'leitura') IS NOT NULL
                       AND (metadados -> 'leitura') NOT IN ('null'::jsonb, '{}'::jsonb)
                     THEN 'concluido'::status_documento ELSE status END
     WHERE id = $1 AND s3_key = $3 AND sha256 = $4`,
    [doc.id, chave, doc.s3Key, doc.sha256],
  );
}

/** Envia ao armazenamento os originais da obra que ainda têm chave `local/`, conferindo o SHA-256 de cada arquivo antes. */
export async function enviarOriginais(
  opcoes: OpcoesEnvio,
  deps: { transacoes: Transacoes; objetos: Objetos; log?: (mensagem: string) => void },
): Promise<ResumoEnvio> {
  const { transacoes, objetos } = deps;
  const log = deps.log ?? (() => undefined);
  const raiz = resolve(opcoes.pasta);
  const docs = await transacoes.transacao(opcoes.empresaId, (c) => pendentes(c, opcoes.obraId));
  const resumo: ResumoEnvio = { pendentes: docs.length, enviados: 0, jaNoArmazenamento: 0, erros: [] };
  for (const [indice, doc] of docs.entries()) {
    try {
      const caminho = resolve(raiz, doc.caminhoRelativo);
      const dentro = relative(raiz, caminho);
      const info = statSync(caminho, { throwIfNoEntry: false });
      if (dentro === ".." || dentro.startsWith(`..${sep}`) || !info?.isFile()) {
        resumo.erros.push(`${doc.caminhoRelativo}: arquivo não está na pasta`);
        continue;
      }
      if ((await sha256DoArquivo(caminho)) !== doc.sha256) {
        resumo.erros.push(`${doc.caminhoRelativo}: conteúdo diferente do catalogado (SHA-256), não enviado`);
        continue;
      }
      const chave = chaveDoOriginal(opcoes.empresaId, doc.sha256, doc.extensao);
      const existente = await objetos.tamanho(chave);
      if (existente === null) {
        await objetos.enviar(chave, readFileSync(caminho), Buffer.from(doc.sha256, "hex").toString("base64"));
        resumo.enviados++;
      } else if (existente === info.size) {
        resumo.jaNoArmazenamento++;
      } else {
        resumo.erros.push(`${doc.caminhoRelativo}: objeto ${chave} já existe com outro tamanho`);
        continue;
      }
      await transacoes.transacao(opcoes.empresaId, (c) => registrar(c, opcoes.empresaId, doc, chave));
    } catch (erro) {
      resumo.erros.push(`${doc.caminhoRelativo}: ${descreverErro(erro)}`);
    }
    if ((indice + 1) % 100 === 0) log(`[${indice + 1}/${docs.length}] originais enviados`);
  }
  return resumo;
}

export const resumoEnvio = (r: ResumoEnvio) =>
  `originais pendentes: ${r.pendentes} | enviados: ${r.enviados} | já no armazenamento: ${r.jaNoArmazenamento} | erros: ${r.erros.length}` +
  r.erros.map((e) => `\n  erro: ${e}`).join("");
