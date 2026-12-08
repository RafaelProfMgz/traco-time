import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { Acesso, RegistrosDePlanejamento } from "../application/portas";
import type { CalculoComCustos } from "../domain/custos";
import type { PedidoRevisavel } from "../domain/pedido";
import { PERMISSAO_PLANEJAR } from "../domain/planejamento";

@Injectable()
export class RegistrosPlanejamentoPostgres implements RegistrosDePlanejamento {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  private naEmpresa<T>(ator: Ator, acesso: Acesso, permissao: string, executar: (client: PoolClient) => Promise<T>) {
    return this.acesso.transacaoComCliente(async (tx, client) => {
      const sessao = await this.empresas.autorizar(tx, ator, acesso.empresa, permissao);
      if ("erro" in sessao) throw sessao.erro;
      await tx.contexto(ator.uid, ator.usuario.id, sessao.empresa.id);
      return executar(client);
    });
  }

  pedido(ator: Ator, acesso: Acesso, registro: string) {
    return this.naEmpresa(ator, acesso, PERMISSAO_PLANEJAR, async (client) => {
      const { rows: [linha] } = await client.query<{ dados: PedidoRevisavel }>(`
        SELECT dados FROM planejamento_pedido WHERE empresa_id = $1 AND registro_id = $2
      `, [acesso.empresa, registro]);
      return linha?.dados;
    });
  }

  gravarPedido(ator: Ator, acesso: Acesso, pedido: PedidoRevisavel) {
    return this.naEmpresa(ator, acesso, PERMISSAO_PLANEJAR, async (client) => {
      const registro_id = createHash("sha256").update(JSON.stringify([acesso.empresa, ator.usuario.id, pedido])).digest("hex");
      const dados = { ...pedido, registro_id };
      await client.query(`
        INSERT INTO planejamento_pedido (empresa_id, registro_id, usuario_id, dados) VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (empresa_id, registro_id) DO NOTHING
      `, [acesso.empresa, registro_id, ator.usuario.id, JSON.stringify(dados)]);
      return dados;
    });
  }

  geracao(ator: Ator, acesso: Acesso, registro: string, geracao: string) {
    return this.naEmpresa(ator, acesso, "orcamento:criar", async (client) => {
      const { rows: [linha] } = await client.query<{ dados: CalculoComCustos }>(`
        SELECT dados FROM planejamento_geracao WHERE empresa_id = $1 AND pedido_registro_id = $2 AND geracao_id = $3
      `, [acesso.empresa, registro, geracao]);
      return linha?.dados;
    });
  }

  gravarGeracao(ator: Ator, acesso: Acesso, registro: string, calculo: CalculoComCustos) {
    return this.naEmpresa(ator, acesso, "orcamento:criar", async (client) => {
      const chave = [acesso.empresa, registro, calculo.geracao_id];
      await client.query(`
        INSERT INTO planejamento_geracao (empresa_id, pedido_registro_id, geracao_id, dados) VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (empresa_id, pedido_registro_id, geracao_id) DO NOTHING
      `, [...chave, JSON.stringify(calculo)]);
      const { rows: [{ dados }] } = await client.query<{ dados: CalculoComCustos }>(`
        SELECT dados FROM planejamento_geracao WHERE empresa_id = $1 AND pedido_registro_id = $2 AND geracao_id = $3
      `, chave);
      return dados;
    });
  }
}
