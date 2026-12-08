import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { PoliticaPrecoRepositorio, PoliticaPrecoTransacao } from "../application/politica-preco.service";
import type { SessaoEmpresa } from "../application/precos.service";
import { politicaPadrao, type PoliticaDaEmpresa } from "../domain/politica-preco";
import type { FontePreco } from "../domain/preco-por-linha";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { instanteIso, naEmpresa } from "./transacao-empresa";

/** Política salva da empresa da transação (RLS), ou a padrão quando não há. */
export async function politicaDaEmpresa(client: PoolClient, empresa: string): Promise<PoliticaDaEmpresa> {
  const { rows: [linha] } = await client.query<{
    fontes: FontePreco[]; fornecedor_id: string | null; razao_social: string | null; ativo: boolean | null; atualizada_em: string;
  }>(`
    SELECT p.fontes::text[] AS fontes, f.id::text AS fornecedor_id, f.razao_social, f.ativo, ${instanteIso("p.atualizada_em")} AS atualizada_em
    FROM politica_preco p
    LEFT JOIN fornecedor f ON f.empresa_id = p.empresa_id AND f.id = p.fornecedor_preferido_id
    WHERE p.empresa_id = $1
  `, [empresa]);
  if (!linha) return politicaPadrao();
  return {
    fontes: linha.fontes,
    fornecedor_preferido: linha.fornecedor_id === null ? null
      : { id: linha.fornecedor_id, razao_social: linha.razao_social!, ativo: linha.ativo! },
    padrao: false,
    atualizada_em: linha.atualizada_em,
  };
}

@Injectable()
export class PoliticaPrecoPostgres implements PoliticaPrecoRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: PoliticaPrecoTransacao, sessao: SessaoEmpresa) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client, vinculo) =>
      executar(new PoliticaPrecoTx(client, vinculo.id), { usuarioId: ator.usuario.id, permissoes: vinculo.permissoes }));
  }
}

export class PoliticaPrecoTx implements PoliticaPrecoTransacao {
  constructor(private readonly client: PoolClient, private readonly empresa: string) {}

  ler() {
    return politicaDaEmpresa(this.client, this.empresa);
  }

  async fornecedorExiste(id: string) {
    const { rowCount } = await this.client.query("SELECT 1 FROM fornecedor WHERE empresa_id = $1 AND id = $2", [this.empresa, id]);
    return rowCount === 1;
  }

  async gravar(fontes: FontePreco[], fornecedorId: string | null, usuarioId: string) {
    await this.client.query(`
      INSERT INTO politica_preco (empresa_id, fontes, fornecedor_preferido_id, atualizada_por)
      VALUES ($1, $2::varchar(20)[], $3, $4)
      ON CONFLICT (empresa_id) DO UPDATE SET fontes = EXCLUDED.fontes,
        fornecedor_preferido_id = EXCLUDED.fornecedor_preferido_id, atualizada_por = EXCLUDED.atualizada_por, atualizada_em = now()
    `, [this.empresa, fontes, fornecedorId, usuarioId]);
  }
}
