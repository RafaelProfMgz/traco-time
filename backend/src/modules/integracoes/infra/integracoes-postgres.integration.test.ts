import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import { readConfig } from "../../../infra/config/config";
import { PostgresService } from "../../../infra/database/postgres.service";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import { IntegracoesService } from "../application/integracoes.service";
import { IntegracoesPostgres } from "./integracoes-postgres";

const host = process.env.TRACO_POSTGRES_HOST;
const porta = process.env.TRACO_POSTGRES_PORT ?? "5432";
const dono = {
  host, port: Number(porta), database: process.env.TRACO_POSTGRES_DB ?? "traco",
  user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local",
};

test("PostgreSQL grava e audita integrações, aplica bloqueio de login e isola empresas com RLS", {
  skip: !host && "defina TRACO_POSTGRES_HOST para usar um banco descartável com as migrações aplicadas",
}, async () => {
  const config = readConfig({
    APP_ENV: "local", FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099", DB_HOST: host, DB_PORT: porta, DB_NAME: dono.database,
    DB_USER: dono.user, DB_APP_USER: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
    DB_APP_PASSWORD: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
  });
  const admin = new Pool(dono);
  const postgres = new PostgresService(config);
  const acesso = new AcessoPostgres(postgres);
  const empresas = new EmpresaService(undefined as never, acesso);
  const integracoes = new IntegracoesService(new IntegracoesPostgres(acesso, empresas));
  const nomes = [`Integracoes A ${randomUUID()}`, `Integracoes B ${randomUUID()}`];
  const uids = [randomUUID(), randomUUID()];
  const ids: string[] = [];

  async function semear(indice: number) {
    const { rows: [{ id: empresa }] } = await admin.query<{ id: string }>(
      "INSERT INTO empresa (nome, plano_id) SELECT $1, id FROM plano WHERE codigo = 'free' RETURNING id", [nomes[indice]],
    );
    ids.push(empresa);
    const uid = uids[indice], nome = `Admin ${indice}`, email = `${uid}@example.test`;
    const { rows: [{ id }] } = await admin.query<{ id: string }>(
      "INSERT INTO usuario (firebase_uid, email, nome) VALUES ($1, $2, $3) RETURNING id", [uid, email, nome],
    );
    await admin.query(`
      INSERT INTO membro (empresa_id, usuario_id, grupo_id)
      SELECT $1, $2, id FROM grupo WHERE codigo = 'admin' AND empresa_id IS NULL
    `, [empresa, id]);
    const ator: Ator = { uid, usuario: { id, nome, email }, origem: {}, metodo: "password" };
    return { empresa, ator };
  }

  try {
    const a = await semear(0);
    const b = await semear(1);
    const estado = { ativa: false, configuracao: {} };
    const primeira = await integracoes.gravar(a.ator, a.empresa, "login-google", estado);
    assert.equal(primeira.integracao?.ativa, false);
    assert.equal(primeira.integracao?.atualizado_por_nome, a.ator.usuario.nome);

    await assert.rejects(integracoes.obter({ ...a.ator, metodo: "google.com" }, a.empresa), (erro: unknown) =>
      erro instanceof ErroAcesso && erro.status === 403 &&
      erro.message === "Sua empresa não permite entrar com esta conta. Use outro método de login.");
    const ler = async (ator: Ator, empresa: string) =>
      (await integracoes.obter(ator, empresa)).integracoes.find(({ id }) => id === "login-google");
    assert.deepEqual(await ler(a.ator, a.empresa), primeira.integracao);
    assert.equal((await ler({ ...b.ator, metodo: "google.com" }, b.empresa))?.ativa, true);
    await assert.rejects(integracoes.gravar(b.ator, a.empresa, "login-google", { ...estado, ativa: true }),
      (erro: unknown) => erro instanceof ErroAcesso && erro.status === 403);

    await postgres.transaction(async (cliente) => {
      await cliente.query("SELECT set_config('app.empresa_id', $1, true)", [b.empresa]);
      assert.equal((await cliente.query("SELECT * FROM integracao_empresa WHERE empresa_id = $1", [a.empresa])).rowCount, 0);
      assert.equal((await cliente.query("UPDATE integracao_empresa SET ativa = true WHERE empresa_id = $1", [a.empresa])).rowCount, 0);
    });

    await integracoes.gravar(a.ator, a.empresa, "login-google", { ...estado, ativa: true });
    assert.equal((await ler({ ...a.ator, metodo: "google.com" }, a.empresa))?.ativa, true);
    const { rows } = await admin.query(`
      SELECT usuario_id, acao, entidade, entidade_id, dados_antes, dados_depois FROM log_auditoria
      WHERE empresa_id = $1 AND entidade = 'integracao' ORDER BY id
    `, [a.empresa]);
    const auditoria = { usuario_id: a.ator.usuario.id, acao: "alterar", entidade: "integracao", entidade_id: "login-google" };
    const ativo = { ...estado, ativa: true };
    assert.deepEqual(rows, [
      { ...auditoria, dados_antes: ativo, dados_depois: estado },
      { ...auditoria, dados_antes: estado, dados_depois: ativo },
    ]);
  } finally {
    await admin.query("DELETE FROM log_auditoria WHERE empresa_id = ANY($1::uuid[])", [ids]);
    await admin.query("DELETE FROM log_acesso WHERE firebase_uid = ANY($1::text[])", [uids]);
    await admin.query("DELETE FROM empresa WHERE id = ANY($1::uuid[])", [ids]);
    await admin.query("DELETE FROM usuario WHERE firebase_uid = ANY($1::text[])", [uids]);
    await Promise.all([admin.end(), postgres.onApplicationShutdown()]);
  }
});
