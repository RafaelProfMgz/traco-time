import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import type {
  FiltroCandidatos, PrecoPorLinhaRepositorio, PrecoPorLinhaTransacao,
} from "../application/preco-por-linha.service";
import type { SessaoEmpresa } from "../application/precos.service";
import { normalizarTexto } from "../domain/preco";
import type { CandidatoDePreco } from "../domain/preco-por-linha";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { politicaDaEmpresa } from "./politica-preco-postgres";
import { naEmpresa } from "./transacao-empresa";

/**
 * Mesma ideia de `normalizarTexto` (NFKD, só ASCII, minúsculas, espaços colapsados, pontas aparadas), só para pré-filtrar
 * no banco: o casamento exato da descrição é refeito no domínio com `normalizarTexto`.
 */
const textoNormalizado = (coluna: string) => String.raw`btrim(regexp_replace(lower(regexp_replace(normalize(${coluna}, NFKD),
  '[^\x01-\x7f]', '', 'g')), '[\s\x1c-\x1f]+', ' ', 'g'), ' .:')`;

@Injectable()
export class PrecoPorLinhaPostgres implements PrecoPorLinhaRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: PrecoPorLinhaTransacao, sessao: SessaoEmpresa) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client, vinculo) =>
      executar(new PrecoPorLinhaTx(client, vinculo.id), { usuarioId: ator.usuario.id, permissoes: vinculo.permissoes }));
  }
}

export class PrecoPorLinhaTx implements PrecoPorLinhaTransacao {
  constructor(private readonly client: PoolClient, private readonly empresa: string) {}

  politica() {
    return politicaDaEmpresa(this.client, this.empresa);
  }

  async candidatos({ fontes, codigos, descricoes, fornecedores }: FiltroCandidatos): Promise<CandidatoDePreco[]> {
    const encontrados: CandidatoDePreco[] = [];
    if (fontes.includes("tabela_propria")) {
      const { rows } = await this.client.query<Omit<CandidatoDePreco, "fonte" | "fornecedor_id" | "fornecedor">>(`
        SELECT c.id::text AS preco_id, i.codigo, c.descricao_normalizada, c.unidade, c.preco_unitario::text AS preco_unitario,
               c.vigente_desde::text AS vigente_desde, c.importacao_lote_id::text AS tabela_id
        FROM custo_insumo_referencia c
        LEFT JOIN insumo i ON i.id = c.insumo_id AND i.empresa_id = c.empresa_id AND i.ativo
        WHERE c.empresa_id = $1 AND c.status IN ('aprovado', 'corrigido') AND c.preco_unitario IS NOT NULL
          AND (i.codigo = ANY($2::text[]) OR c.descricao_normalizada = ANY($3::text[]))
        ORDER BY c.id
      `, [this.empresa, codigos, descricoes]);
      encontrados.push(...rows.map((r) => ({ ...r, fonte: "tabela_propria" as const, fornecedor_id: null, fornecedor: null })));
    }
    if (fontes.includes("fornecedor")) {
      const { rows } = await this.client.query<{
        preco_id: string; codigo: string | null; descricao: string; unidade: string; preco_unitario: string;
        vigente_desde: string; fornecedor_id: string; fornecedor: string;
      }>(`
        SELECT pf.id::text AS preco_id, i.codigo, i.descricao, i.unidade, pf.preco::text AS preco_unitario,
               pf.vigente_desde::text AS vigente_desde, f.id::text AS fornecedor_id, f.razao_social AS fornecedor
        FROM insumo_fornecedor pf
        JOIN insumo i ON i.id = pf.insumo_id AND i.empresa_id = pf.empresa_id
        JOIN fornecedor f ON f.id = pf.fornecedor_id AND f.empresa_id = pf.empresa_id
        WHERE pf.empresa_id = $1 AND i.ativo AND f.ativo
          AND ($4::text[] IS NULL OR f.id::text = ANY($4::text[]))
          AND (i.codigo = ANY($2::text[]) OR ${textoNormalizado("i.descricao")} = ANY($3::text[]))
        ORDER BY pf.id
      `, [this.empresa, codigos, descricoes, fornecedores]);
      encontrados.push(...rows.map(({ descricao, ...r }) => ({
        ...r, fonte: "fornecedor" as const, descricao_normalizada: normalizarTexto(descricao), tabela_id: null,
      })));
    }
    return encontrados;
  }
}
