import { Pool } from "pg";
import { readConfig, type Config } from "../../infra/config/config";
import { PostgresService } from "../../infra/database/postgres.service";
import { EmpresasAdmin, TransacoesPostgres, type Transacoes } from "./banco";
import { ErroDeUso } from "./erros";
import { ProcessamentoHttp } from "./processamento";

const PRAZO_COMANDO_MS = 120_000;

export interface Ambiente {
  config: Config;
  transacoes: Transacoes;
  /** Papel dono do banco, só quando `DB_USER` e `DB_PASSWORD` estão definidos. */
  empresas?: EmpresasAdmin;
  processamento: ProcessamentoHttp;
  encerrar(): Promise<void>;
}

/** Cliente do serviço privado de processamento, com prazo mínimo de 60 s para os comandos. */
export function processamentoDe(config: Config): ProcessamentoHttp {
  return new ProcessamentoHttp({
    url: config.processamentoUrl,
    timeoutMs: Math.max(config.processamentoTimeoutMs, 60_000),
    limiteBytes: config.processamentoLimiteMb * 1024 * 1024,
  });
}

/**
 * Dados da obra vão pelo papel de runtime (sujeito ao RLS), com a empresa fixada por transação. O papel dono do banco
 * (`migration_url` do legado) só procura ou cria a empresa pelo nome, pois o RLS esconde as outras empresas do papel de runtime.
 */
export function abrirAmbiente(env: NodeJS.ProcessEnv = process.env): Ambiente {
  const config = readConfig(env);
  const postgres = new PostgresService({ ...config, timeout: Math.max(config.timeout, PRAZO_COMANDO_MS) });
  let empresas: EmpresasAdmin | undefined;
  if (env.DB_USER?.trim() && env.DB_PASSWORD) {
    if (env.DB_USER === config.database.user) throw new ErroDeUso("DB_USER deve ser o papel dono do banco, diferente do papel de runtime");
    const { host, port, database } = config.database;
    empresas = new EmpresasAdmin(
      new Pool({
        host, port, database, user: env.DB_USER, password: env.DB_PASSWORD, max: 1,
        connectionTimeoutMillis: config.timeout, statement_timeout: PRAZO_COMANDO_MS,
      }),
    );
  }
  return {
    config,
    transacoes: new TransacoesPostgres(postgres),
    empresas,
    processamento: processamentoDe(config),
    async encerrar() {
      await postgres.onApplicationShutdown();
      await empresas?.encerrar();
    },
  };
}
