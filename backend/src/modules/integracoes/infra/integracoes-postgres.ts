import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { naEmpresa } from "../../acervo/infra/transacao-empresa";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres, auditar } from "../../empresa/infra/acesso-postgres";
import type { EstadoIntegracao, IntegracoesRepositorio, IntegracoesTransacao } from "../application/integracoes.service";
import type { DefinicaoIntegracao } from "../domain/catalogo";

type LinhaIntegracao = Omit<EstadoIntegracao, "atualizado_em"> & { atualizado_em: Date; integracao_id: string };

@Injectable()
export class IntegracoesPostgres implements IntegracoesRepositorio {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string | undefined,
    executar: (tx: IntegracoesTransacao, permissoes: string[]) => Promise<T>) {
    return naEmpresa(this.acesso, this.empresas, ator, empresa, permissao, (client, vinculo) =>
      executar(new IntegracoesTx(client, vinculo.id, ator.usuario), vinculo.permissoes));
  }
}

class IntegracoesTx implements IntegracoesTransacao {
  constructor(private readonly client: PoolClient, private readonly empresa: string, private readonly usuario: Ator["usuario"]) {}

  async listar() {
    const { rows } = await this.client.query<LinhaIntegracao>(`
      SELECT i.integracao_id, i.ativa, i.configuracao, i.atualizado_em, u.nome AS atualizado_por_nome
      FROM integracao_empresa i
      LEFT JOIN usuario u ON u.id = i.atualizado_por
      WHERE i.empresa_id = $1
    `, [this.empresa]);
    return rows.map((linha) => ({ ...linha, atualizado_em: linha.atualizado_em.toISOString() }));
  }

  async gravar(def: DefinicaoIntegracao, estado: DefinicaoIntegracao["padrao"]) {
    const chave = [this.empresa, def.id];
    // Serializa a leitura do estado anterior e o upsert, inclusive se for a primeira gravação.
    await this.client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [this.empresa, `integracao:${def.id}`]);
    const { rows: [antes] } = await this.client.query<DefinicaoIntegracao["padrao"]>(`
      SELECT ativa, configuracao FROM integracao_empresa WHERE empresa_id = $1 AND integracao_id = $2
    `, chave);
    const { rows: [linha] } = await this.client.query<Pick<LinhaIntegracao, "atualizado_em">>(`
      INSERT INTO integracao_empresa (empresa_id, integracao_id, ativa, configuracao, atualizado_por, atualizado_em)
      VALUES ($1, $2, $3, $4, $5, clock_timestamp())
      ON CONFLICT (empresa_id, integracao_id) DO UPDATE SET ativa = EXCLUDED.ativa,
        configuracao = EXCLUDED.configuracao, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = EXCLUDED.atualizado_em
      RETURNING atualizado_em
    `, [...chave, estado.ativa, estado.configuracao, this.usuario.id]);
    await auditar(this.client, this.empresa, this.usuario.id, "alterar", "integracao", def.id, antes ?? def.padrao, estado);
    return { ...estado, atualizado_em: linha.atualizado_em.toISOString(), atualizado_por_nome: this.usuario.nome };
  }
}
