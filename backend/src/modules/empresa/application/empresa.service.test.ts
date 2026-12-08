import assert from "node:assert/strict";
import { setTimeout as esperar } from "node:timers/promises";
import { describe, test } from "node:test";
import { ErroAcesso, type Conta, type Membro, type Usuario, type Vinculo } from "../domain/acesso";
import { EmpresaService, type Ator } from "./empresa.service";
import type { Identidade, RepositorioAcesso, TransacaoAcesso } from "./portas";

const EMPRESA = "00000000-0000-4000-8000-000000000001";
const ADMIN: Usuario = { id: "00000000-0000-4000-8000-0000000000a1", email: "admin@exemplo.test", nome: "Admin" };
const ATOR: Ator = { uid: "uid-admin", usuario: ADMIN, origem: { ip: "127.0.0.1" } };

type Negado = { empresaId: string; motivo: string };

class BancoFalso implements RepositorioAcesso {
  eventos: string[] = [];
  abertas = 0;
  travada = false;
  empresaAtiva = true;
  planoAusente = false;
  plano = { nome: "Básico", max_usuarios: 3 as number | null };
  grupos = new Set(["admin", "comercial", "engenheiro"]);
  permissoes = ["membro:gerenciar"];
  usuarios = new Map<string, Usuario>([[ATOR.uid, ADMIN]]);
  membros = new Map<string, boolean>([[ADMIN.id, true]]);
  negados: Negado[] = [];
  falhasNoVinculo = 0;
  falhaNosPlanos?: Error;
  private fila = Promise.resolve();

  async transacao<T>(executar: (tx: TransacaoAcesso) => Promise<T>): Promise<T> {
    this.abertas++;
    const tx = new TransacaoFalsa(this);
    try {
      const resultado = await executar(tx);
      tx.confirmar();
      return resultado;
    } catch (error) {
      if (error instanceof ErroAcesso) throw error;
      throw new ErroAcesso(503, "Serviço temporariamente indisponível");
    } finally {
      tx.soltar?.();
      this.abertas--;
    }
  }

  async planos() {
    if (this.falhaNosPlanos) throw this.falhaNosPlanos;
    return [{ codigo: "free", nome: "Free", max_usuarios: 1 }];
  }

  async travar() {
    const anterior = this.fila;
    let soltar!: () => void;
    this.fila = new Promise((resolve) => { soltar = resolve; });
    await anterior;
    this.travada = true;
    this.eventos.push("lock");
    return () => {
      this.travada = false;
      this.eventos.push("unlock");
      soltar();
    };
  }

  ativos() {
    return [...this.membros.values()].filter(Boolean).length;
  }
}

class TransacaoFalsa implements TransacaoAcesso {
  soltar?: () => void;
  private readonly novosUsuarios = new Map<string, Usuario>();
  private readonly novosMembros = new Map<string, boolean>();

  constructor(private readonly banco: BancoFalso) {}

  confirmar() {
    for (const [uid, usuario] of this.novosUsuarios) this.banco.usuarios.set(uid, usuario);
    for (const [id, ativo] of this.novosMembros) this.banco.membros.set(id, ativo);
  }

  async contexto() {}

  async sincronizar(conta: Conta) {
    const usuario = this.banco.usuarios.get(conta.uid) ?? this.novosUsuarios.get(conta.uid)
      ?? { id: `usuario-${conta.uid}`, email: conta.email, nome: conta.nome };
    this.novosUsuarios.set(conta.uid, usuario);
    return usuario;
  }

  async registrarLogin() {}

  async registrarNegado(_uid: string, _usuarioId: string, empresaId: string, motivo: string) {
    this.banco.negados.push({ empresaId, motivo });
  }

  async empresasDoUsuario(usuarioId: string) {
    return (await this.vinculos(usuarioId)).map(({ id, nome }) => ({ id, nome }));
  }

  async vinculos(_usuarioId: string, empresaId?: string): Promise<Vinculo[]> {
    if (!this.banco.empresaAtiva || (empresaId && empresaId !== EMPRESA)) return [];
    return [{ id: EMPRESA, nome: "Construtora Exemplo", grupo: "admin", permissoes: this.banco.permissoes }];
  }

  async planos() { return []; }
  async planoAtivo() { return undefined; }

  async grupoPadrao(codigo: string) {
    return this.banco.grupos.has(codigo) ? `grupo-${codigo}` : undefined;
  }

  async criarEmpresa(): Promise<never> { throw new Error("não usado"); }
  async detalhar() { return undefined; }
  async membros() { return []; }

  async planoDaEmpresa() {
    this.banco.eventos.push("plano");
    return this.banco.planoAusente ? undefined : this.banco.plano;
  }

  async bloquearEmpresa() {
    this.soltar = await this.banco.travar();
    return this.banco.planoAusente ? undefined : this.banco.plano;
  }

  async contarAtivos() {
    return this.banco.ativos();
  }

  async vincular(_empresaId: string, usuario: Usuario, _grupoId: string, grupo: string): Promise<Membro> {
    if (this.banco.falhasNoVinculo > 0) {
      this.banco.falhasNoVinculo--;
      throw Object.assign(new Error("conexão encerrada"), { code: "57P01" });
    }
    if (this.banco.membros.get(usuario.id)) throw new ErroAcesso(409, "Este usuário já faz parte da empresa.");
    this.novosMembros.set(usuario.id, true);
    return { id: `membro-${usuario.id}`, usuario_id: usuario.id, nome: usuario.nome, email: usuario.email, grupo, ativo: true };
  }
}

class FirebaseFalso implements Identidade {
  contas = new Map<string, Conta>();
  chamadas = 0;
  abertasNaChamada: number[] = [];
  falha?: ErroAcesso;

  constructor(private readonly banco: BancoFalso, private readonly atraso = 0) {}

  async verificar(): Promise<never> { throw new Error("não usado"); }

  async obterOuCriar(email: string, nome: string | null) {
    this.chamadas++;
    this.banco.eventos.push("firebase");
    this.abertasNaChamada.push(this.banco.abertas + (this.banco.travada ? 100 : 0));
    await esperar(this.atraso);
    if (this.falha) throw this.falha;
    const conta = this.contas.get(email) ?? { uid: `traco-membro-${this.contas.size + 1}`, email, nome };
    this.contas.set(email, conta);
    return conta;
  }
}

function montar(atraso = 0) {
  const banco = new BancoFalso();
  const firebase = new FirebaseFalso(banco, atraso);
  return { banco, firebase, service: new EmpresaService(firebase, banco) };
}

const convite = (email: string, grupo = "comercial") => ({ email, nome: " Pessoa ", grupo });

async function rejeita(promessa: Promise<unknown>, status: number, detail: string) {
  await assert.rejects(promessa, (error: unknown) => {
    assert.ok(error instanceof ErroAcesso);
    assert.equal(error.status, status);
    assert.equal(error.message, detail);
    return true;
  });
}

describe("EmpresaService.adicionarMembro", () => {
  test("consulta o Firebase sem transação aberta e só depois trava a empresa", async () => {
    const { banco, firebase, service } = montar();
    const membro = await service.adicionarMembro(ATOR, undefined, convite("nova@exemplo.test"));
    assert.equal(membro.usuario_id, "usuario-traco-membro-1");
    assert.equal(membro.nome, "Pessoa");
    assert.deepEqual(firebase.abertasNaChamada, [0]);
    assert.deepEqual(banco.eventos, ["plano", "firebase", "lock", "unlock"]);
  });

  test("mantém as vagas exatas com convites simultâneos", async () => {
    const { banco, firebase, service } = montar(5);
    const emails = ["a", "b", "c", "d", "e"].map((nome) => `${nome}@exemplo.test`);
    const resultados = await Promise.allSettled(emails.map((email) => service.adicionarMembro(ATOR, EMPRESA, convite(email))));
    const aceitos = resultados.filter((r) => r.status === "fulfilled");
    const recusados = resultados.flatMap((r) => (r.status === "rejected" ? [r.reason as ErroAcesso] : []));
    assert.equal(aceitos.length, 2);
    assert.equal(banco.ativos(), 3);
    assert.deepEqual(recusados.map((e) => [e.status, e.message]),
      Array(3).fill([409, "O plano Básico atingiu o limite de 3 usuários ativos."]));
    assert.ok(firebase.abertasNaChamada.every((abertas) => abertas === 0));
    assert.equal(banco.travada, false);
  });

  test("reenvio após falha no Postgres reaproveita a conta já criada", async () => {
    const { banco, firebase, service } = montar();
    banco.falhasNoVinculo = 1;
    await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("nova@exemplo.test")), 503,
      "Serviço temporariamente indisponível");
    assert.equal(banco.ativos(), 1);
    assert.equal(banco.usuarios.has("traco-membro-1"), false);

    const membro = await service.adicionarMembro(ATOR, EMPRESA, convite("nova@exemplo.test"));
    assert.equal(firebase.contas.size, 1);
    assert.equal(membro.usuario_id, "usuario-traco-membro-1");
    assert.equal(banco.ativos(), 2);
    assert.equal(banco.travada, false);
  });

  test("recusa antes do Firebase com o status e o detail do legado", async () => {
    const casos: [(banco: BancoFalso) => void, number, string][] = [
      [(b) => { b.planoAusente = true; }, 404, "Empresa não encontrada"],
      [(b) => { b.grupos.delete("comercial"); }, 400, "Perfil de acesso não encontrado"],
      [(b) => { b.plano = { nome: "Solo", max_usuarios: 1 }; }, 409, "O plano Solo atingiu o limite de 1 usuários ativos."],
    ];
    for (const [preparar, status, detail] of casos) {
      const { banco, firebase, service } = montar();
      banco.membros.set("inativo", false);
      preparar(banco);
      await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test")), status, detail);
      assert.equal(firebase.chamadas, 0, detail);
      assert.equal(banco.eventos.includes("lock"), false, detail);
    }
  });

  test("empresa desativada enquanto o Firebase responde devolve 404 sob o lock", async () => {
    const { banco, firebase, service } = montar();
    const obter = firebase.obterOuCriar.bind(firebase);
    firebase.obterOuCriar = async (email, nome) => {
      const conta = await obter(email, nome);
      banco.planoAusente = true;
      return conta;
    };
    await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test")), 404, "Empresa não encontrada");
    assert.deepEqual(banco.eventos, ["plano", "firebase", "lock", "unlock"]);
    assert.equal(banco.ativos(), 1);
  });

  test("repassa o erro do Firebase sem travar a empresa", async () => {
    const { banco, firebase, service } = montar();
    firebase.falha = new ErroAcesso(503, "Não foi possível acessar o serviço de contas. Tente novamente.");
    await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test")), 503,
      "Não foi possível acessar o serviço de contas. Tente novamente.");
    assert.equal(banco.eventos.includes("lock"), false);
  });

  test("membro já ativo continua 409", async () => {
    const { banco, firebase, service } = montar();
    await service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test"));
    await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test")), 409,
      "Este usuário já faz parte da empresa.");
    assert.equal(firebase.chamadas, 2);
    assert.equal(banco.ativos(), 2);
  });

  test("sem membro:gerenciar não chega ao Firebase e registra o acesso negado", async () => {
    const { banco, firebase, service } = montar();
    banco.permissoes = [];
    await rejeita(service.adicionarMembro(ATOR, EMPRESA, convite("x@exemplo.test")), 403, "Sem permissão");
    assert.equal(firebase.chamadas, 0);
    assert.deepEqual(banco.negados, [{ empresaId: EMPRESA, motivo: "sem_permissao:membro:gerenciar" }]);
  });
});

describe("EmpresaService.planos", () => {
  test("lista os planos sem exigir autenticação", async () => {
    const { service } = montar();
    assert.deepEqual(await service.planos(), [{ codigo: "free", nome: "Free", max_usuarios: 1 }]);
  });

  test("falha do banco não vira 503, como no legado", async () => {
    const { banco, service } = montar();
    banco.falhaNosPlanos = Object.assign(new Error("conexão recusada"), { code: "ECONNREFUSED" });
    await assert.rejects(service.planos(), (error: unknown) => !(error instanceof ErroAcesso));
  });
});
