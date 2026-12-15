import { isIP } from "node:net";
import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { PostgresService } from "../../../infra/database/postgres.service";
import { logger } from "../../../infra/logging/log";
import type { EmpresaDetalhe, Origem, RepositorioAcesso, TransacaoAcesso, VinculoComLogins } from "../application/portas";
import { ErroAcesso, type Conta, type Empresa, type Membro, type NovaEmpresa, type Plano, type Sessao, type Usuario, type Vinculo } from "../domain/acesso";

@Injectable()
export class AcessoPostgres implements RepositorioAcesso {
  constructor(private readonly postgres: PostgresService) {}

  async transacao<T>(executar: (tx: TransacaoAcesso) => Promise<T>): Promise<T> {
    return this.transacaoComCliente(executar);
  }

  planos() {
    return this.postgres.transaction((client) => new AcessoTransacao(client).planos());
  }

  async transacaoComCliente<T>(executar: (tx: TransacaoAcesso, client: PoolClient) => Promise<T>): Promise<T> {
    try {
      return await this.postgres.transaction((client) => executar(new AcessoTransacao(client), client));
    } catch (error) {
      if (error instanceof ErroAcesso) throw error;
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      logger.warn({ message: "Transação de acesso falhou", code }, "AcessoPostgres");
      throw new ErroAcesso(503, "Serviço temporariamente indisponível");
    }
  }
}

class AcessoTransacao implements TransacaoAcesso {
  constructor(private readonly client: PoolClient) {}

  async contexto(uid = "", usuarioId = "", empresaId = "") {
    await this.client.query(`
      SELECT set_config('app.firebase_uid', $1, true),
             set_config('app.usuario_id', $2, true),
             set_config('app.empresa_id', $3, true)
    `, [uid, usuarioId, empresaId]);
  }

  async sincronizar(conta: Conta) {
    const email = conta.email.trim().toLowerCase();
    if (!email) throw new ErroAcesso(401, "A conta precisa ter um e-mail");
    const result = await this.client.query<Usuario>(`
      INSERT INTO usuario (firebase_uid, email, nome) VALUES ($1, $2, $3)
      ON CONFLICT (firebase_uid) DO UPDATE
      SET email = EXCLUDED.email, nome = EXCLUDED.nome, atualizado_em = now()
      RETURNING id, email, nome
    `, [conta.uid, email, conta.nome]);
    return result.rows[0];
  }

  async registrarLogin(sessao: Sessao, usuarioId: string, origem: Origem) {
    const metodo = ["password", "google.com", "microsoft.com"].includes(sessao.metodo) ? sessao.metodo : null;
    await this.client.query(`
      INSERT INTO log_acesso (usuario_id, firebase_uid, evento, metodo, auth_time, ip, user_agent)
      VALUES ($1, $2, 'login', $3, to_timestamp($4), $5, $6)
      ON CONFLICT (firebase_uid, auth_time) WHERE evento = 'login' DO NOTHING
    `, [usuarioId, sessao.uid, metodo, sessao.authTime, ipValido(origem.ip), origem.userAgent?.slice(0, 512) || null]);
  }

  async registrarNegado(uid: string, usuarioId: string, empresaId: string, motivo: string, ip?: string) {
    await this.client.query(`
      INSERT INTO log_acesso (firebase_uid, usuario_id, empresa_id, evento, motivo, ip)
      VALUES ($1, $2, $3, 'acesso_negado', $4, $5)
    `, [uid, usuarioId, empresaId, motivo, ipValido(ip)]);
  }

  async empresasDoUsuario(usuarioId: string) {
    const result = await this.client.query<Pick<Vinculo, "id" | "nome">>(`
      SELECT e.id, e.nome
      FROM membro m
      JOIN empresa e ON e.id = m.empresa_id
      WHERE m.usuario_id = $1 AND m.ativo AND e.ativa
      ORDER BY e.nome
    `, [usuarioId]);
    return result.rows;
  }

  async vinculos(usuarioId: string, empresaId?: string, integracoesLogin?: readonly string[]) {
    const consultaIntegracoes = integracoesLogin ? `, ARRAY(
               SELECT i.integracao_id FROM integracao_empresa i
               WHERE i.empresa_id = e.id AND i.integracao_id = ANY($3::varchar[]) AND NOT i.ativa
             ) AS logins_bloqueados` : "";
    const result = await this.client.query<VinculoComLogins>(`
      SELECT e.id, e.nome, g.codigo AS grupo,
             COALESCE(array_agg(p.codigo ORDER BY p.codigo COLLATE "C") FILTER (WHERE p.codigo IS NOT NULL), '{}') AS permissoes${consultaIntegracoes}
      FROM membro m
      JOIN empresa e ON e.id = m.empresa_id
      JOIN grupo g ON g.id = m.grupo_id
      LEFT JOIN grupo_permissao gp ON gp.grupo_id = g.id
      LEFT JOIN permissao p ON p.id = gp.permissao_id
      WHERE m.usuario_id = $1 AND m.ativo AND e.ativa AND ($2::uuid IS NULL OR e.id = $2)
      GROUP BY e.id, g.codigo
      ORDER BY e.nome
    `, integracoesLogin ? [usuarioId, empresaId ?? null, integracoesLogin] : [usuarioId, empresaId ?? null]);
    return result.rows;
  }

  async planos() {
    const result = await this.client.query<Plano>(`
      SELECT codigo, nome, max_usuarios FROM plano WHERE ativo
      ORDER BY max_usuarios ASC NULLS LAST, nome
    `);
    return result.rows;
  }

  async planoAtivo(codigo: string) {
    const result = await this.client.query<{ id: string }>("SELECT id FROM plano WHERE codigo = $1 AND ativo", [codigo]);
    return result.rows[0]?.id;
  }

  async grupoPadrao(codigo: string) {
    const result = await this.client.query<{ id: string }>(
      "SELECT id FROM grupo WHERE codigo = $1 AND empresa_id IS NULL", [codigo],
    );
    return result.rows[0]?.id;
  }

  async criarEmpresa(id: string, planoId: string, usuarioId: string, dados: NovaEmpresa) {
    const endereco = dados.endereco;
    const termos = dados.termos_versao ?? null;
    const result = await this.client.query<Empresa>(`
      INSERT INTO empresa (
        id, plano_id, nome, cnpj, cep, logradouro, numero, complemento, bairro, cidade, uf,
        termos_versao, termos_aceitos_em, termos_aceitos_por
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::varchar,
               CASE WHEN $12::varchar IS NOT NULL THEN now() END, CASE WHEN $12::varchar IS NOT NULL THEN $13::uuid END)
      ON CONFLICT (cnpj) DO NOTHING RETURNING id, nome, cnpj
    `, [id, planoId, dados.nome.trim(), dados.cnpj ?? null,
      endereco?.cep, endereco?.logradouro?.trim() || null, endereco?.numero?.trim() || null,
      endereco?.complemento?.trim() || null, endereco?.bairro?.trim() || null,
      endereco?.cidade?.trim() || null, endereco?.uf, termos, usuarioId]);
    const empresa = result.rows[0];
    if (!empresa) throw new ErroAcesso(400, "CNPJ já cadastrado");
    await auditar(this.client, id, usuarioId, "criar", "empresa", id, null, { nome: empresa.nome, plano: dados.plano });
    return empresa;
  }

  async detalhar(id: string) {
    const result = await this.client.query<EmpresaDetalhe>(`
      SELECT e.id, e.nome, e.cnpj, e.cep, e.logradouro, e.numero, e.complemento, e.bairro, e.cidade, e.uf,
             p.nome AS plano, p.max_usuarios
      FROM empresa e JOIN plano p ON p.id = e.plano_id WHERE e.id = $1 AND e.ativa
    `, [id]);
    return result.rows[0];
  }

  async membros(empresaId: string) {
    const result = await this.client.query<Membro>(`
      SELECT m.id, m.usuario_id, u.email, u.nome, g.codigo AS grupo, m.ativo
      FROM membro m JOIN usuario u ON u.id = m.usuario_id JOIN grupo g ON g.id = m.grupo_id
      WHERE m.empresa_id = $1 ORDER BY u.email
    `, [empresaId]);
    return result.rows;
  }

  planoDaEmpresa(id: string) {
    return this.plano(id, "");
  }

  bloquearEmpresa(id: string) {
    return this.plano(id, "FOR UPDATE OF e");
  }

  private async plano(id: string, trava: "" | "FOR UPDATE OF e") {
    const result = await this.client.query<Pick<Plano, "nome" | "max_usuarios">>(`
      SELECT p.nome, p.max_usuarios FROM empresa e JOIN plano p ON p.id = e.plano_id
      WHERE e.id = $1 AND e.ativa ${trava}
    `, [id]);
    return result.rows[0];
  }

  async contarAtivos(empresaId: string) {
    const result = await this.client.query<{ ativos: number }>(`
      SELECT count(*)::integer AS ativos FROM membro WHERE empresa_id = $1 AND ativo
    `, [empresaId]);
    return result.rows[0].ativos;
  }

  async vincular(empresaId: string, usuario: Usuario, grupoId: string, grupo: string, adminId: string) {
    const atual = await this.client.query<{ id: string; grupo_id: string; ativo: boolean }>(
      "SELECT id, grupo_id, ativo FROM membro WHERE empresa_id = $1 AND usuario_id = $2", [empresaId, usuario.id],
    );
    const anterior = atual.rows[0];
    if (anterior?.ativo) throw new ErroAcesso(409, "Este usuário já faz parte da empresa.");
    const result = await this.client.query<{ id: string }>(`
      INSERT INTO membro (empresa_id, usuario_id, grupo_id) VALUES ($1, $2, $3)
      ON CONFLICT (empresa_id, usuario_id) DO UPDATE
      SET grupo_id = EXCLUDED.grupo_id, ativo = true, atualizado_em = now()
      WHERE NOT membro.ativo
      RETURNING id
    `, [empresaId, usuario.id, grupoId]);
    const membro = result.rows[0];
    if (!membro) throw new ErroAcesso(409, "Este usuário já faz parte da empresa.");
    await auditar(this.client, empresaId, adminId, anterior ? "alterar" : "criar", "membro", membro.id,
      anterior ? { grupo_id: anterior.grupo_id, ativo: false } : null,
      { usuario_id: usuario.id, grupo, ...(adminId !== usuario.id && { ativo: true }) });
    return { id: membro.id, usuario_id: usuario.id, nome: usuario.nome, email: usuario.email, grupo, ativo: true };
  }

}

export async function auditar(
  client: PoolClient, empresaId: string, usuarioId: string, acao: string, entidade: string, entidadeId: string,
  antes: object | null, depois: object,
) {
  await client.query(`
    INSERT INTO log_auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, dados_antes, dados_depois)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
  `, [empresaId, usuarioId, acao, entidade, entidadeId, antes, depois]);
}

function ipValido(ip?: string) {
  return ip && isIP(ip) ? ip : null;
}
