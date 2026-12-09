import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type {
  ArquivosRepositorio, ArquivosTransacao, DadosDoDocumento, SessaoArquivos,
} from "../application/arquivos.service";
import type { DocumentoRegistro, Entidade } from "../domain/arquivo";

/** Tabela, coluna em `documento_vinculo` e tipo do id de cada entidade. O nome nunca vem do pedido. */
const ENTIDADE: Record<Entidade, { tabela: string; coluna: string; tipo: "bigint" | "uuid" }> = {
  obra: { tabela: "obra", coluna: "obra_id", tipo: "bigint" },
  fornecedor: { tabela: "fornecedor", coluna: "fornecedor_id", tipo: "uuid" },
  orcamento: { tabela: "orcamento", coluna: "orcamento_id", tipo: "uuid" },
  controle_proposta: { tabela: "controle_proposta", coluna: "controle_proposta_id", tipo: "bigint" },
  armazem_graneleiro: { tabela: "armazem_graneleiro", coluna: "armazem_graneleiro_id", tipo: "bigint" },
};

const instanteIso = (coluna: string) => `(CASE WHEN extract(microseconds FROM ${coluna})::int % 1000000 = 0
    THEN to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
    ELSE to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  END || 'Z')`;

const COLUNAS = `d.id::text AS id, d.nome_arquivo, d.extensao, d.tamanho_bytes::text AS tamanho_bytes, d.disciplina,
  d.status::text AS status, ${instanteIso("d.criado_em")} AS criado_em, d.s3_key,
  d.metadados ->> 'content_type' AS content_type`;

@Injectable()
export class ArquivosPostgres implements ArquivosRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  async transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: ArquivosTransacao, sessao: SessaoArquivos) => Promise<T>,
  ): Promise<T> {
    const resultado = await this.acesso.transacaoComCliente(async (tx, client) => {
      const autorizado = await this.empresas.autorizar(tx, ator, empresa, permissao);
      if ("erro" in autorizado) return autorizado;
      const sessao = { empresaId: autorizado.empresa.id, usuarioId: ator.usuario.id };
      return { dados: await executar(new ArquivosTx(client, sessao.empresaId), sessao) };
    });
    if ("erro" in resultado) throw resultado.erro;
    return resultado.dados;
  }
}

export class ArquivosTx implements ArquivosTransacao {
  constructor(private readonly client: PoolClient, private readonly empresa: string) {}

  async entidadeExiste(entidade: Entidade, id: string) {
    const { tabela, tipo } = ENTIDADE[entidade];
    const { rowCount } = await this.client.query(
      `SELECT 1 FROM ${tabela} WHERE empresa_id = $1 AND id = $2::${tipo}`, [this.empresa, id]);
    return rowCount === 1;
  }

  async documentoPorSha(sha256: string) {
    const { rows: [documento] } = await this.client.query<DocumentoRegistro>(
      `SELECT ${COLUNAS} FROM documento d WHERE d.empresa_id = $1 AND d.sha256 = $2
       ORDER BY (d.status = 'concluido' AND d.s3_key NOT LIKE 'local/%') DESC, d.id
       LIMIT 1`, [this.empresa, sha256]);
    return documento;
  }

  async criarDocumento(dados: DadosDoDocumento) {
    const { rows: [documento] } = await this.client.query<DocumentoRegistro>(`
      INSERT INTO documento AS d
        (empresa_id, obra_id, nome_arquivo, extensao, tamanho_bytes, disciplina, caminho_relativo, s3_key, sha256, metadados, status)
      VALUES ($1, $2::bigint, $3, $4, $5, $6, NULL, $7, $8, $9::jsonb, 'na_fila')
      RETURNING ${COLUNAS}
    `, [this.empresa, dados.obraId, dados.nome, dados.extensao, dados.tamanho, dados.disciplina, dados.chave, dados.sha256,
      dados.contentType === null ? null : JSON.stringify({ content_type: dados.contentType })]);
    return documento;
  }

  async vinculado(documentoId: string, entidade: Entidade, id: string) {
    const { coluna, tipo } = ENTIDADE[entidade];
    const { rowCount } = await this.client.query(`
      SELECT 1 FROM documento_vinculo WHERE empresa_id = $1 AND documento_id = $2::bigint AND ${coluna} = $3::${tipo}
    `, [this.empresa, documentoId, id]);
    return rowCount === 1;
  }

  async vincular(documentoId: string, entidade: Entidade, id: string, usuarioId: string) {
    const { coluna, tipo } = ENTIDADE[entidade];
    await this.client.query(`
      INSERT INTO documento_vinculo (empresa_id, documento_id, criado_por, ${coluna})
      VALUES ($1, $2::bigint, $3, $4::${tipo})
    `, [this.empresa, documentoId, usuarioId, id]);
  }

  async documento(id: string) {
    const { rows: [documento] } = await this.client.query<DocumentoRegistro>(
      `SELECT ${COLUNAS} FROM documento d WHERE d.empresa_id = $1 AND d.id = $2::bigint`, [this.empresa, id]);
    return documento;
  }

  async concluir(id: string) {
    const { rows: [documento] } = await this.client.query<DocumentoRegistro>(`
      UPDATE documento d SET status = 'concluido', atualizado_em = now()
      WHERE d.empresa_id = $1 AND d.id = $2::bigint
      RETURNING ${COLUNAS}
    `, [this.empresa, id]);
    return documento;
  }

  async listar(entidade: Entidade, id: string) {
    const { coluna, tipo } = ENTIDADE[entidade];
    const { rows } = await this.client.query<DocumentoRegistro>(`
      SELECT ${COLUNAS} FROM documento d
      WHERE d.empresa_id = $1 AND (
        d.id IN (SELECT v.documento_id FROM documento_vinculo v WHERE v.empresa_id = $1 AND v.${coluna} = $2::${tipo})
        ${entidade === "obra" ? "OR d.obra_id = $2::bigint" : ""}
      )
      ORDER BY d.criado_em DESC, d.id DESC
    `, [this.empresa, id]);
    return rows;
  }
}
