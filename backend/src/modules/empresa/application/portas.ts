import type { Conta, Empresa, Endereco, Membro, NovaEmpresa, Plano, Sessao, Usuario, Vinculo } from "../domain/acesso";

export type Origem = { ip?: string; userAgent?: string };
export type EmpresaDetalhe = Empresa & Endereco & { plano: string; max_usuarios: number | null };
export type VinculoComLogins = Vinculo & { logins_bloqueados?: string[] };

export interface Identidade {
  verificar(token: string): Promise<Sessao>;
  obterOuCriar(email: string, nome: string | null): Promise<Conta>;
}

export interface TransacaoAcesso {
  contexto(uid?: string, usuarioId?: string, empresaId?: string): Promise<void>;
  sincronizar(conta: Conta): Promise<Usuario>;
  registrarLogin(sessao: Sessao, usuarioId: string, origem: Origem): Promise<void>;
  registrarNegado(uid: string, usuarioId: string, empresaId: string, motivo: string, ip?: string): Promise<void>;
  empresasDoUsuario(usuarioId: string): Promise<Pick<Vinculo, "id" | "nome">[]>;
  vinculos(usuarioId: string, empresaId?: string, integracoesLogin?: readonly string[]): Promise<VinculoComLogins[]>;
  planos(): Promise<Plano[]>;
  planoAtivo(codigo: string): Promise<string | undefined>;
  grupoPadrao(codigo: string): Promise<string | undefined>;
  criarEmpresa(id: string, planoId: string, usuarioId: string, dados: NovaEmpresa): Promise<Empresa>;
  detalhar(id: string): Promise<EmpresaDetalhe | undefined>;
  membros(empresaId: string): Promise<Membro[]>;
  planoDaEmpresa(id: string): Promise<Pick<Plano, "nome" | "max_usuarios"> | undefined>;
  bloquearEmpresa(id: string): Promise<Pick<Plano, "nome" | "max_usuarios"> | undefined>;
  contarAtivos(empresaId: string): Promise<number>;
  vincular(empresaId: string, usuario: Usuario, grupoId: string, grupo: string, adminId: string): Promise<Membro>;
}

export interface RepositorioAcesso {
  transacao<T>(executar: (tx: TransacaoAcesso) => Promise<T>): Promise<T>;
  planos(): Promise<Plano[]>;
}
