import { randomUUID } from "node:crypto";
import { LOGINS_FEDERADOS } from "../../integracoes/domain/catalogo";
import { ErroAcesso, TERMOS_VERSAO, type NovaEmpresa, type Usuario, type Vinculo } from "../domain/acesso";
import type { Identidade, Origem, RepositorioAcesso, TransacaoAcesso } from "./portas";

export type Ator = { uid: string; usuario: Usuario; origem: Origem; metodo?: string };

export class EmpresaService {
  constructor(private readonly identidade: Identidade, private readonly repositorio: RepositorioAcesso) {}

  async autenticar(token: string | undefined, origem: Origem): Promise<Ator> {
    const bearer = /^Bearer[ \t]+(\S+)$/i.exec(token ?? "");
    if (!bearer) throw new ErroAcesso(401, "Não autenticado");
    const sessao = await this.identidade.verificar(bearer[1]);
    const usuario = await this.repositorio.transacao(async (tx) => {
      await tx.contexto(sessao.uid);
      const usuario = await tx.sincronizar(sessao);
      await tx.contexto(sessao.uid, usuario.id);
      await tx.registrarLogin(sessao, usuario.id, origem);
      return usuario;
    });
    return { uid: sessao.uid, usuario, origem, metodo: sessao.metodo };
  }

  perfil(ator: Ator) {
    return this.repositorio.transacao(async (tx) => {
      await tx.contexto(ator.uid, ator.usuario.id);
      const empresas: Vinculo[] = [];
      for (const { id } of await tx.empresasDoUsuario(ator.usuario.id)) {
        await tx.contexto(ator.uid, ator.usuario.id, id);
        empresas.push(...await tx.vinculos(ator.usuario.id, id));
      }
      return { usuario: ator.usuario, empresas };
    });
  }

  planos() {
    return this.repositorio.planos();
  }

  cadastrar(ator: Ator, dados: NovaEmpresa) {
    return this.repositorio.transacao(async (tx) => {
      await tx.contexto(ator.uid, ator.usuario.id);
      const planoId = await tx.planoAtivo(dados.plano);
      if (!planoId) throw new ErroAcesso(400, "Escolha um plano disponível para a empresa.");
      const grupo = await tx.grupoPadrao("admin");
      if (!grupo) throw new ErroAcesso(400, "Dados iniciais ausentes: rode as migrações");
      if (dados.termos_versao != null && dados.termos_versao !== TERMOS_VERSAO) {
        throw new ErroAcesso(400, "Os termos de uso mudaram. Recarregue a página e aceite a versão atual");
      }
      const id = randomUUID();
      await tx.contexto(ator.uid, ator.usuario.id, id);
      const empresa = await tx.criarEmpresa(id, planoId, ator.usuario.id, dados);
      await tx.vincular(id, ator.usuario, grupo, "admin", ator.usuario.id);
      return empresa;
    });
  }

  detalhe(ator: Ator, empresaId?: string) {
    return this.comEmpresa(ator, empresaId, undefined, async (tx, empresa) => {
      const detalhe = await tx.detalhar(empresa.id);
      if (!detalhe) throw new ErroAcesso(404, "Empresa não encontrada");
      return { ...detalhe, grupo: empresa.grupo, pode_gerenciar_membros: empresa.permissoes.includes("membro:gerenciar") };
    });
  }

  membros(ator: Ator, empresaId?: string) {
    return this.comEmpresa(ator, empresaId, "membro:gerenciar", (tx, empresa) => tx.membros(empresa.id));
  }

  async adicionarMembro(ator: Ator, empresaId: string | undefined, dados: { email: string; nome?: string | null; grupo: string }) {
    const empresa = await this.comEmpresa(ator, empresaId, "membro:gerenciar", async (tx, empresa) => {
      await this.checarVaga(tx, empresa.id, dados.grupo, false);
      return empresa.id;
    });
    const conta = await this.identidade.obterOuCriar(dados.email, dados.nome?.trim() || null);
    return this.repositorio.transacao(async (tx) => {
      await tx.contexto(ator.uid, ator.usuario.id, empresa);
      const grupoId = await this.checarVaga(tx, empresa, dados.grupo, true);
      await tx.contexto(conta.uid);
      const usuario = await tx.sincronizar(conta);
      await tx.contexto(ator.uid, ator.usuario.id, empresa);
      return tx.vincular(empresa, usuario, grupoId, dados.grupo, ator.usuario.id);
    });
  }

  private async checarVaga(tx: TransacaoAcesso, empresaId: string, grupo: string, bloquear: boolean) {
    const plano = bloquear ? await tx.bloquearEmpresa(empresaId) : await tx.planoDaEmpresa(empresaId);
    if (!plano) throw new ErroAcesso(404, "Empresa não encontrada");
    const grupoId = await tx.grupoPadrao(grupo);
    if (!grupoId) throw new ErroAcesso(400, "Perfil de acesso não encontrado");
    if (plano.max_usuarios !== null && await tx.contarAtivos(empresaId) >= plano.max_usuarios) {
      throw new ErroAcesso(409, `O plano ${plano.nome} atingiu o limite de ${plano.max_usuarios} usuários ativos.`);
    }
    return grupoId;
  }

  private async comEmpresa<T>(
    ator: Ator,
    empresaId: string | undefined,
    permissao: string | undefined,
    executar: (tx: TransacaoAcesso, empresa: Vinculo) => Promise<T>,
  ): Promise<T> {
    const resultado = await this.repositorio.transacao(async (tx) => {
      const autorizado = await this.autorizar(tx, ator, empresaId, permissao);
      if ("erro" in autorizado) return { erro: autorizado.erro };
      return { valor: await executar(tx, autorizado.empresa) };
    });
    if ("erro" in resultado && resultado.erro) throw resultado.erro;
    return resultado.valor as T;
  }

  async autorizar(tx: TransacaoAcesso, ator: Ator, empresaId?: string, permissao?: string):
    Promise<{ empresa: Vinculo } | { erro: ErroAcesso }> {
    await tx.contexto(ator.uid, ator.usuario.id);
    const empresas = await tx.empresasDoUsuario(ator.usuario.id);
    if (!empresaId && empresas.length > 1) throw new ErroAcesso(400, "Informe a empresa no header X-Empresa-Id");
    const escolhido = empresaId ? empresas.find((empresa) => empresa.id === empresaId) : empresas[0];
    if (!escolhido) {
      if (!empresaId) throw new ErroAcesso(403, "Você ainda não participa de nenhuma empresa");
      await tx.registrarNegado(ator.uid, ator.usuario.id, empresaId, "sem_vinculo", ator.origem.ip);
      return { erro: new ErroAcesso(403, "Você não tem acesso a esta empresa") };
    }
    await tx.contexto(ator.uid, ator.usuario.id, escolhido.id);
    const integracao = ator.metodo === "google.com" || ator.metodo === "microsoft.com" ? LOGINS_FEDERADOS[ator.metodo] : undefined;
    const [vinculo] = await tx.vinculos(ator.usuario.id, escolhido.id, integracao ? Object.values(LOGINS_FEDERADOS) : undefined);
    if (!vinculo) {
      await tx.registrarNegado(ator.uid, ator.usuario.id, escolhido.id, "sem_vinculo", ator.origem.ip);
      return { erro: new ErroAcesso(403, "Você não tem acesso a esta empresa") };
    }
    const { logins_bloqueados, ...empresa } = vinculo;
    if (integracao && logins_bloqueados?.includes(integracao)) {
      await tx.registrarNegado(ator.uid, ator.usuario.id, empresa.id, `login_desligado:${integracao}`, ator.origem.ip);
      return { erro: new ErroAcesso(403, "Sua empresa não permite entrar com esta conta. Use outro método de login.") };
    }
    if (permissao && !empresa.permissoes.includes(permissao)) {
      await tx.registrarNegado(ator.uid, ator.usuario.id, empresa.id, `sem_permissao:${permissao}`, ator.origem.ip);
      return { erro: new ErroAcesso(403, "Sem permissão") };
    }
    return { empresa };
  }

}
