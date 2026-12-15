import type { PoolClient } from "pg";
import type { Ator, EmpresaService } from "../../empresa/application/empresa.service";
import type { Vinculo } from "../../empresa/domain/acesso";
import type { AcessoPostgres } from "../../empresa/infra/acesso-postgres";

export async function naEmpresa<T>(
  acesso: AcessoPostgres,
  empresas: EmpresaService,
  ator: Ator,
  empresa: string | undefined,
  permissao: string | undefined,
  executar: (client: PoolClient, vinculo: Vinculo) => Promise<T>,
): Promise<T> {
  const resultado = await acesso.transacaoComCliente(async (tx, client) => {
    const autorizado = await empresas.autorizar(tx, ator, empresa, permissao);
    if ("erro" in autorizado) return autorizado;
    return { dados: await executar(client, autorizado.empresa) };
  });
  if ("erro" in resultado) throw resultado.erro;
  return resultado.dados;
}

export const instanteIso = (coluna: string) => `(CASE WHEN extract(microseconds FROM ${coluna})::int % 1000000 = 0
    THEN to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
    ELSE to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  END || 'Z')`;
