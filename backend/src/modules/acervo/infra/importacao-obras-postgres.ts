import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { inserirItens, inserirLinhasBrutas, vincularDocumentoObra } from "../../../comandos/obra/banco";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { ArquivoPreparado, ImportacaoObrasRepositorio, ObraImportada } from "../application/importacao-obras.service";
import type { PedidoImportacaoObra } from "../domain/importacao-obra";
import { ArquivoRecusado } from "../domain/importacao/planilha";
import { RevisaoLoteTx } from "./revisao-lote-postgres";
import { naEmpresa } from "./transacao-empresa";

export const PERMISSAO_IMPORTACAO_OBRAS = "projeto:importar";

@Injectable()
export class ImportacaoObrasPostgres implements ImportacaoObrasRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  autorizar(ator: Ator, empresa: string | undefined, aprovar: boolean) {
    return this.transacao(ator, empresa, aprovar, async (_client, id) => id);
  }

  existente(ator: Ator, empresa: string, chave: string) {
    return this.transacao(ator, empresa, true, (client, id) => existente(client, id, chave));
  }

  gravar(ator: Ator, empresa: string, chave: string, pedido: PedidoImportacaoObra, arquivos: ArquivoPreparado[]) {
    return this.transacao(ator, empresa, true, async (client, id): Promise<ObraImportada> => {
      const { rows: [obra] } = await client.query<{ id: number }>(`
        INSERT INTO obra (empresa_id, nome, tipologia, status, importacao_chave)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (empresa_id, importacao_chave) DO NOTHING
        RETURNING id
      `, [id, pedido.nome, pedido.tipologia || "não identificado", pedido.status, chave]);
      if (!obra) {
        const anterior = await existente(client, id, chave);
        if (!anterior) throw new ErroAcesso(409, "A importação foi alterada. Tente novamente.");
        return anterior;
      }

      const revisao = new RevisaoLoteTx(client, id);
      const resultados: ObraImportada["arquivos"] = [];
      const ordenados = [...arquivos].sort((a, b) => a.arquivo.sha256.localeCompare(b.arquivo.sha256));
      for (const pronto of ordenados) {
        const documentoId = await criarDocumento(client, id, obra.id, pronto);
        await vincularDocumentoObra(client, id, documentoId, obra.id, ator.usuario.id);
        const aba = pronto.tabela.aba ?? "CSV";
        const origem = { empresaId: id, obraId: obra.id, documentoId };
        await inserirLinhasBrutas(client, origem, [
          { aba, linha: pronto.tabela.linha_cabecalho, valores: serializarLinha(pronto.tabela.cabecalhos) },
          ...pronto.tabela.linhas.map(({ numero, celulas }) =>
            ({ aba, linha: numero, valores: serializarLinha(celulas.map((celula) => celula?.texto ?? null)) })),
        ]);
        const inseridos = await inserirItens(client, origem, pronto.itens.flatMap(({ item }) => item ? [{ aba, item }] : []));
        const aprovacao = await revisao.aprovar({ aba, documentoId, incluirAlertas: pedido.incluir_alertas ?? false,
          justificativa: pedido.justificativa }, ator.usuario.id);
        if (!aprovacao) throw new Error("Uma aba importada não está disponível para revisão");
        resultados.push({ documento_id: documentoId, aba, aprovadas: aprovacao.aprovadas, pendentes: inseridos - aprovacao.aprovadas });
      }
      if (!resultados.some(({ aprovadas }) => aprovadas > 0)) throw new ArquivoRecusado("Nenhuma linha foi aprovada.");
      return { obra_id: obra.id, reaproveitada: false, arquivos: resultados };
    });
  }

  private transacao<T>(ator: Ator, empresa: string | undefined, aprovar: boolean, executar: (client: PoolClient, id: string) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, PERMISSAO_IMPORTACAO_OBRAS, (client, vinculo) => {
      if (!vinculo.permissoes.includes("obra:gerenciar") || (aprovar && !vinculo.permissoes.includes("insumo:gerenciar"))) {
        throw new ErroAcesso(403, "Seu perfil não tem permissão para esta ação.");
      }
      return executar(client, vinculo.id);
    });
  }
}

const serializarLinha = (valores: (string | null)[]) => JSON.stringify(valores.map((valor) => valor?.replaceAll("\0", "�") ?? null));

async function existente(client: PoolClient, empresa: string, chave: string): Promise<ObraImportada | undefined> {
  const { rows: [obra] } = await client.query<{ id: number }>(`
    SELECT id FROM obra WHERE empresa_id = $1 AND importacao_chave = $2
  `, [empresa, chave]);
  if (!obra) return undefined;
  const { rows: arquivos } = await client.query<ObraImportada["arquivos"][number]>(`
    SELECT d.id AS documento_id, i.aba,
      count(*) FILTER (WHERE i.status IN ('aprovado', 'corrigido'))::int AS aprovadas,
      count(*) FILTER (WHERE i.status = 'pendente')::int AS pendentes
    FROM documento d
    JOIN item_planilha i ON i.empresa_id = d.empresa_id AND i.documento_id = d.id AND i.obra_id = d.obra_id
    WHERE d.empresa_id = $1 AND d.obra_id = $2 AND (d.metadados ->> 'importacao_obra') = 'true'
    GROUP BY d.id, i.aba ORDER BY d.id
  `, [empresa, obra.id]);
  return { obra_id: obra.id, reaproveitada: true, arquivos };
}

async function criarDocumento(client: PoolClient, empresa: string, obra: number, pronto: ArquivoPreparado) {
  const { arquivo, tabela, chave, mapeamento } = pronto;
  const { rows: [documento] } = await client.query<{ id: number }>(`
    INSERT INTO documento (empresa_id, obra_id, nome_arquivo, extensao, tamanho_bytes, disciplina, revisao,
      s3_key, sha256, metadados, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 'concluido')
    ON CONFLICT (empresa_id, obra_id, sha256) DO NOTHING
    RETURNING id
  `, [
    empresa, obra, arquivo.nome_arquivo, tabela.formato, arquivo.tamanho_bytes, arquivo.disciplina || null,
    arquivo.revisao || null, chave, arquivo.sha256, JSON.stringify({
      importacao_obra: true, linha_cabecalho: tabela.linha_cabecalho, separador: tabela.separador,
      convencao_decimal: arquivo.convencao_decimal ?? "virgula", mapeamento,
    }),
  ]);
  if (!documento) throw new ErroAcesso(409, `${arquivo.nome_arquivo}: este conteúdo já está vinculado a um documento da empresa.`);
  return documento.id;
}
