import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { BuscaDados, FiltroItens } from "../application/portas";
import {
  type FornecedorEncontrado, type ObraEncontrada,
  chaveHistorico, type Acesso, type ItemEncontrado, type OrcamentoResumo, type OrigemHistorico, type ReferenciaHistorico,
  type TextoEncontrado, type TipoHistorico,
} from "../domain/busca";
import { fornecedoresParecidos } from "../domain/nome-parecido";

// `obra`, `documento`, `linha` e `pagina` são `integer` no banco: o driver já os entrega como `number`.
const inteiro = (valor: unknown) => Number(valor);
const inteiroOuNulo = (valor: unknown) => valor === null || valor === undefined ? null : Number(valor);

const TIPOS_SEM_OBRA: readonly TipoHistorico[] = ["centro_custo", "centro_custo_descricao", "custo_insumo_referencia"];

// O nome da tabela vem de `TipoHistorico` (união fechada), nunca de texto livre.
function consultaHistorico(tipo: TipoHistorico) {
  const status = tipo === "planilha_linha" ? "'bruto'" : "r.status";
  const obra = TIPOS_SEM_OBRA.includes(tipo) ? "NULL::integer" : "r.obra_id";
  return `
    SELECT r.id::text AS id, ${obra} AS obra_id, ${status} AS status, r.documento_id,
           d.nome_arquivo AS arquivo, r.aba, r.linha
    FROM ${tipo} r
    JOIN documento d ON d.id = r.documento_id AND d.empresa_id = r.empresa_id
    WHERE r.empresa_id = $1 AND r.id = ANY($2::bigint[])
  `;
}

@Injectable()
export class BuscaPostgres implements BuscaDados {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  async acessar(ator: Ator, empresa: string | undefined, permissao: string): Promise<Acesso> {
    const resultado = await this.acesso.transacaoComCliente((tx) => this.empresas.autorizar(tx, ator, empresa, permissao));
    if ("erro" in resultado) throw resultado.erro;
    return { empresa: resultado.empresa.id, permissoes: resultado.empresa.permissoes };
  }

  private comContexto<T>(ator: Ator, acesso: Acesso, executar: (client: PoolClient) => Promise<T>) {
    return this.acesso.transacaoComCliente(async (tx, client) => {
      await tx.contexto(ator.uid, ator.usuario.id, acesso.empresa);
      return executar(client);
    });
  }

  fornecedores(ator: Ator, acesso: Acesso, termo: string) {
    return this.comContexto(ator, acesso, async (client) => {
      const { rows } = await client.query<{ id: string; razao_social: string; nome_fantasia: string | null }>(
        "SELECT id, razao_social, nome_fantasia FROM fornecedor WHERE empresa_id = $1", [acesso.empresa]);
      const achados = fornecedoresParecidos(termo, rows);
      if (!achados.length) return { nomes: [], insumos: [] };
      const insumos = await client.query<{ insumo_id: string }>(`
        SELECT DISTINCT insumo_id FROM insumo_fornecedor WHERE empresa_id = $1 AND fornecedor_id = ANY($2::uuid[])
      `, [acesso.empresa, achados.map(({ id }) => id)]);
      return {
        nomes: achados.map((f) => f.nome_fantasia || f.razao_social).sort(),
        insumos: insumos.rows.map(({ insumo_id }) => insumo_id).sort(),
      };
    });
  }

  itens(ator: Ator, acesso: Acesso, ids: string[], filtro: FiltroItens) {
    return this.comContexto(ator, acesso, async (client) => {
      const parametros: unknown[] = [acesso.empresa, ids];
      const condicoes: string[] = [];
      if (filtro.obraId !== undefined) condicoes.push(`AND i.obra_id = $${parametros.push(filtro.obraId)}`);
      if (filtro.insumoId !== undefined) condicoes.push(`AND i.insumo_id = $${parametros.push(filtro.insumoId)}::uuid`);
      const { rows } = await client.query(`
        SELECT i.id::text AS id, i.obra_id, o.nome AS obra_nome, i.documento_id, d.nome_arquivo, d.revisao,
               i.aba, i.linha, i.descricao, i.unidade, i.quantidade,
               ${filtro.mostrarInsumo ? "n.id AS insumo_id, n.codigo AS insumo_codigo, n.descricao AS insumo_nome"
                 : "NULL::uuid AS insumo_id, NULL AS insumo_codigo, NULL AS insumo_nome"}
        FROM item_planilha i
        JOIN documento d ON d.id = i.documento_id AND d.empresa_id = i.empresa_id
        JOIN obra o ON o.id = i.obra_id AND o.empresa_id = i.empresa_id
        ${filtro.mostrarInsumo ? "LEFT JOIN insumo n ON n.id = i.insumo_id AND n.empresa_id = i.empresa_id" : ""}
        WHERE i.status IN ('aprovado', 'corrigido') AND d.status <> 'superado'
          AND i.empresa_id = $1 AND i.id = ANY($2::bigint[]) ${condicoes.join(" ")}
      `, parametros);
      return new Map(rows.map((row): [string, ItemEncontrado] => [row.id, {
        id: row.id, obra_id: inteiro(row.obra_id), obra_nome: row.obra_nome, documento_id: inteiro(row.documento_id),
        nome_arquivo: row.nome_arquivo, revisao: row.revisao, aba: row.aba, linha: inteiro(row.linha),
        descricao: row.descricao, unidade: row.unidade, quantidade: row.quantidade,
        insumo_id: row.insumo_id, insumo_codigo: row.insumo_codigo, insumo_nome: row.insumo_nome,
      }]));
    });
  }

  textos(ator: Ator, acesso: Acesso, ids: string[], obraId?: number) {
    return this.comContexto(ator, acesso, async (client) => {
      const parametros: unknown[] = [acesso.empresa, ids];
      const obra = obraId === undefined ? "" : `AND t.obra_id = $${parametros.push(obraId)}`;
      const { rows } = await client.query(`
        SELECT t.id::text AS id, t.obra_id, o.nome AS obra_nome, t.documento_id, d.nome_arquivo,
               d.caminho_relativo AS caminho, d.revisao, t.pagina, t.metodo
        FROM documento_texto t
        JOIN documento d ON d.id = t.documento_id AND d.empresa_id = t.empresa_id
        JOIN obra o ON o.id = t.obra_id AND o.empresa_id = t.empresa_id
        WHERE t.empresa_id = $1 AND t.id = ANY($2::bigint[]) ${obra}
      `, parametros);
      return new Map(rows.map((row): [string, Omit<TextoEncontrado, "trecho">] => [row.id, {
        id: row.id, obra_id: inteiro(row.obra_id), obra_nome: row.obra_nome, documento_id: inteiro(row.documento_id),
        nome_arquivo: row.nome_arquivo, caminho: row.caminho, revisao: row.revisao,
        pagina: inteiroOuNulo(row.pagina), metodo: row.metodo,
      }]));
    });
  }

  historico(ator: Ator, acesso: Acesso, referencias: ReferenciaHistorico[]) {
    return this.comContexto(ator, acesso, async (client) => {
      const porTipo = new Map<TipoHistorico, string[]>();
      for (const { tipo, registro_id } of referencias) porTipo.set(tipo, [...porTipo.get(tipo) ?? [], registro_id]);
      const confirmados = new Map<string, OrigemHistorico>();
      for (const [tipo, ids] of porTipo) {
        const { rows } = await client.query(consultaHistorico(tipo), [acesso.empresa, ids]);
        for (const row of rows) {
          confirmados.set(chaveHistorico({ tipo, registro_id: row.id }), {
            obra_id: inteiroOuNulo(row.obra_id), status: row.status, documento_id: inteiro(row.documento_id),
            arquivo: row.arquivo, aba: row.aba, linha: inteiro(row.linha),
          });
        }
      }
      return confirmados;
    });
  }

  obras(ator: Ator, acesso: Acesso, ids: number[]) {
    return this.comContexto(ator, acesso, async (client) => {
      const { rows } = await client.query<ObraEncontrada>(`
        SELECT id, nome, codigo, tipologia, cidade, uf FROM obra WHERE empresa_id = $1 AND id = ANY($2::bigint[])
      `, [acesso.empresa, ids]);
      const porId = new Map(rows.map((row) => [inteiro(row.id), { ...row, id: inteiro(row.id) }]));
      return ids.flatMap((id) => porId.get(id) ?? []);
    });
  }

  fornecedoresEncontrados(ator: Ator, acesso: Acesso, termo: string, limite: number) {
    return this.comContexto(ator, acesso, async (client) => {
      const { rows } = await client.query<{ id: string; razao_social: string; nome_fantasia: string | null; cidade: string | null; uf: string | null }>(
        "SELECT id, razao_social, nome_fantasia, cidade, uf FROM fornecedor WHERE empresa_id = $1 AND ativo", [acesso.empresa]);
      return fornecedoresParecidos(termo, rows)
        .map((f): FornecedorEncontrado => ({ id: f.id, nome: f.nome_fantasia || f.razao_social, cidade: f.cidade, uf: f.uf }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
        .slice(0, limite);
    });
  }

  orcamentos(ator: Ator, acesso: Acesso, ids: string[], limite: number) {
    const verPrecos = acesso.permissoes.includes("preco:ver");
    return this.comContexto(ator, acesso, async (client) => {
      const { rows } = await client.query<OrcamentoResumo>(`
        SELECT o.id, o.codigo, o.titulo, o.status,
          CASE WHEN extract(microseconds FROM o.criado_em)::int % 1000000 = 0
            THEN to_char(o.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
            ELSE to_char(o.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
          END || 'Z' AS criado_em,
          CASE WHEN $2 THEN o.total END AS total,
          (SELECT coalesce(u.nome, u.email) FROM usuario u WHERE u.id = o.criado_por) AS autor,
          (SELECT count(*)::int FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id) AS n_itens,
          (SELECT count(*)::int FROM orcamento_item i WHERE i.empresa_id = o.empresa_id AND i.orcamento_id = o.id
            AND i.custo_unitario IS NULL) AS itens_sem_custo,
          c.nome AS cliente
        FROM orcamento o LEFT JOIN cliente c ON c.id = o.cliente_id AND c.empresa_id = o.empresa_id
        WHERE o.empresa_id = $1 AND o.id = ANY($3::uuid[]) ORDER BY o.criado_em DESC, o.id DESC LIMIT $4
      `, [acesso.empresa, verPrecos, ids, limite]);
      const posicao = new Map(ids.map((id, i) => [id, i]));
      return rows.sort((a, b) => posicao.get(a.id)! - posicao.get(b.id)!);
    });
  }
}
