import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ErroAcesso, GRUPOS, type Usuario, type Vinculo } from "../domain/acesso";
import { EmpresaService, type Ator } from "./empresa.service";
import type { Identidade, RepositorioAcesso, TransacaoAcesso } from "./portas";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const OUTRA = "00000000-0000-4000-8000-0000000000ff";
const USUARIO: Usuario = { id: "00000000-0000-4000-8000-0000000000u1", email: "pessoa@exemplo.test", nome: "Pessoa" };
const ATOR: Ator = { uid: "uid-pessoa", usuario: USUARIO, origem: { ip: "203.0.113.7" } };

type Negado = { uid: string; usuarioId: string; empresaId: string; motivo: string; ip?: string };

const vinculo = (id: string, nome: string, permissoes: string[] = ["acervo:ler"]): Vinculo =>
  ({ id, nome, grupo: "comercial", permissoes });

class BancoFalso implements RepositorioAcesso {
  logAcesso: Negado[] = [];
  contextos: [string?, string?, string?][] = [];
  vinculosAtivos: Vinculo[] = [];
  vinculosSobContexto?: Vinculo[];
  loginsBloqueados: string[] = [];

  async transacao<T>(executar: (tx: TransacaoAcesso) => Promise<T>): Promise<T> {
    const pendentes: Negado[] = [];
    const resultado = await executar(this.tx(pendentes));
    this.logAcesso.push(...pendentes);
    return resultado;
  }

  async planos(): Promise<never> { throw new Error("não usado"); }

  tx(pendentes: Negado[]): TransacaoAcesso {
    const naoUsado = async (): Promise<never> => { throw new Error("não usado"); };
    return {
      contexto: async (uid, usuarioId, empresaId) => { this.contextos.push([uid, usuarioId, empresaId]); },
      registrarNegado: async (uid, usuarioId, empresaId, motivo, ip) => {
        pendentes.push({ uid, usuarioId, empresaId, motivo, ip });
      },
      empresasDoUsuario: async (usuarioId) => {
        assert.equal(usuarioId, USUARIO.id);
        return this.vinculosAtivos.map(({ id, nome }) => ({ id, nome }));
      },
      vinculos: async (usuarioId, empresaId, integracoesLogin) => {
        assert.equal(usuarioId, USUARIO.id);
        const contexto = this.contextos.at(-1)?.[2];
        const grupoVisivel = (v: Vinculo) => (GRUPOS as readonly string[]).includes(v.grupo) || v.id === contexto;
        const base = empresaId ? (this.vinculosSobContexto ?? this.vinculosAtivos) : this.vinculosAtivos;
        return base.filter((v) => (!empresaId || v.id === empresaId) && grupoVisivel(v))
          .map((v) => integracoesLogin
            ? { ...v, logins_bloqueados: this.loginsBloqueados.filter((id) => integracoesLogin.includes(id)) } : v);
      },
      membros: async () => [],
      sincronizar: naoUsado, registrarLogin: naoUsado, planos: naoUsado, planoAtivo: naoUsado, grupoPadrao: naoUsado,
      criarEmpresa: naoUsado, detalhar: naoUsado, planoDaEmpresa: naoUsado, bloquearEmpresa: naoUsado,
      contarAtivos: naoUsado, vincular: naoUsado,
    };
  }
}

const identidade: Identidade = {
  verificar: async () => { throw new Error("não usado"); },
  obterOuCriar: async () => { throw new Error("não usado"); },
};

function montar(vinculos: Vinculo[]) {
  const banco = new BancoFalso();
  banco.vinculosAtivos = vinculos;
  return { banco, service: new EmpresaService(identidade, banco) };
}

function autorizar(banco: BancoFalso, service: EmpresaService, empresaId?: string, permissao?: string) {
  return banco.transacao((tx) => service.autorizar(tx, ATOR, empresaId, permissao));
}

function erro(resultado: { empresa: Vinculo } | { erro: ErroAcesso }) {
  assert.ok("erro" in resultado, "esperava acesso negado");
  return [resultado.erro.status, resultado.erro.message];
}

async function lanca(promessa: Promise<unknown>, status: number, detail: string) {
  await assert.rejects(promessa, (error: unknown) => {
    assert.ok(error instanceof ErroAcesso);
    assert.deepEqual([error.status, error.message], [status, detail]);
    return true;
  });
}

const negado = (empresaId: string, motivo: string): Negado =>
  ({ uid: ATOR.uid, usuarioId: USUARIO.id, empresaId, motivo, ip: ATOR.origem.ip });

describe("EmpresaService.autorizar", () => {
  test("zero empresas sem X-Empresa-Id: 403 sem registro", async () => {
    const { banco, service } = montar([]);
    await lanca(autorizar(banco, service), 403, "Você ainda não participa de nenhuma empresa");
    assert.deepEqual(banco.logAcesso, []);
  });

  test("zero empresas com X-Empresa-Id: 403 e sem_vinculo no log_acesso", async () => {
    const { banco, service } = montar([]);
    assert.deepEqual(erro(await autorizar(banco, service, A)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(banco.logAcesso, [negado(A, "sem_vinculo")]);
  });

  test("uma empresa sem X-Empresa-Id: escolhe a única e fixa o contexto", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa")]);
    assert.deepEqual(await autorizar(banco, service), { empresa: vinculo(A, "Alfa") });
    assert.deepEqual(banco.contextos.at(-1), [ATOR.uid, USUARIO.id, A]);
    assert.deepEqual(banco.logAcesso, []);
  });

  test("várias empresas sem X-Empresa-Id: 400 sem registro", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa"), vinculo(B, "Beta")]);
    await lanca(autorizar(banco, service), 400, "Informe a empresa no header X-Empresa-Id");
    assert.deepEqual(banco.logAcesso, []);
    assert.equal(banco.contextos.some(([, , empresa]) => empresa), false);
  });

  test("várias empresas com X-Empresa-Id: escolhe a do cabeçalho", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa"), vinculo(B, "Beta")]);
    assert.deepEqual(await autorizar(banco, service, B), { empresa: vinculo(B, "Beta") });
    assert.deepEqual(banco.contextos.at(-1), [ATOR.uid, USUARIO.id, B]);
  });

  test("X-Empresa-Id de outra empresa: 403, sem_vinculo e contexto sem a empresa", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa"), vinculo(B, "Beta")]);
    assert.deepEqual(erro(await autorizar(banco, service, OUTRA)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(banco.logAcesso, [negado(OUTRA, "sem_vinculo")]);
    assert.equal(banco.contextos.some(([, , empresa]) => empresa === OUTRA), false);
  });

  test("vínculo inativo: a empresa some da lista e o acesso é negado com sem_vinculo", async () => {
    const { banco, service } = montar([vinculo(B, "Beta")]);
    assert.deepEqual(erro(await autorizar(banco, service, A)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(banco.logAcesso, [negado(A, "sem_vinculo")]);
  });

  test("vínculo desativado entre as consultas: 403 e sem_vinculo", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa")]);
    banco.vinculosSobContexto = [];
    assert.deepEqual(erro(await autorizar(banco, service)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(banco.logAcesso, [negado(A, "sem_vinculo")]);
  });

  test("permissão removida: 403 Sem permissão e sem_permissao:<código>", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa", ["membro:gerenciar"])]);
    banco.vinculosSobContexto = [vinculo(A, "Alfa", [])];
    assert.deepEqual(erro(await autorizar(banco, service, A, "membro:gerenciar")), [403, "Sem permissão"]);
    assert.deepEqual(banco.logAcesso, [negado(A, "sem_permissao:membro:gerenciar")]);
  });

  test("permissão presente: autoriza sem registro", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa", ["membro:gerenciar"])]);
    assert.deepEqual(await autorizar(banco, service, A, "membro:gerenciar"),
      { empresa: vinculo(A, "Alfa", ["membro:gerenciar"]) });
    assert.deepEqual(banco.logAcesso, []);
  });

  test("aplica o bloqueio só ao método de login federado que a empresa desligou", async () => {
    const alfa = vinculo(A, "Alfa");
    const { banco, service } = montar([alfa]);
    const entrar = (metodo: string) =>
      banco.transacao((tx) => service.autorizar(tx, { ...ATOR, metodo }, A));

    for (const [metodo, id, outro] of [
      ["google.com", "login-google", "microsoft.com"],
      ["microsoft.com", "login-microsoft", "google.com"],
    ]) {
      banco.loginsBloqueados = [id];
      assert.deepEqual(erro(await entrar(metodo)),
        [403, "Sua empresa não permite entrar com esta conta. Use outro método de login."]);
      assert.deepEqual(banco.logAcesso.at(-1), negado(A, `login_desligado:${id}`));
      assert.deepEqual(await entrar("password"), { empresa: alfa });
      assert.deepEqual(await entrar(outro), { empresa: alfa });
      banco.loginsBloqueados = [];
      assert.deepEqual(await entrar(metodo), { empresa: alfa });
    }
  });

  test("grupo personalizado da empresa: lê o grupo só depois de fixar a empresa no contexto", async () => {
    const proprio = { ...vinculo(A, "Alfa", ["orcamento:criar"]), grupo: "orcamentista" };
    const { banco, service } = montar([proprio]);
    assert.deepEqual(await autorizar(banco, service, undefined, "orcamento:criar"), { empresa: proprio });
    assert.deepEqual(await autorizar(banco, service, A, "orcamento:criar"), { empresa: proprio });
    assert.deepEqual(banco.contextos.at(-1), [ATOR.uid, USUARIO.id, A]);
    assert.deepEqual(banco.logAcesso, []);
  });

  test("grupo personalizado com X-Empresa-Id de outra empresa: 403 sem fixar a outra no contexto", async () => {
    const { banco, service } = montar([{ ...vinculo(A, "Alfa"), grupo: "orcamentista" }]);
    assert.deepEqual(erro(await autorizar(banco, service, OUTRA)), [403, "Você não tem acesso a esta empresa"]);
    assert.deepEqual(banco.logAcesso, [negado(OUTRA, "sem_vinculo")]);
    assert.equal(banco.contextos.some(([, , empresa]) => empresa === OUTRA), false);
  });

  test("a rota devolve o erro depois de confirmar o registro no log_acesso", async () => {
    const { banco, service } = montar([vinculo(A, "Alfa")]);
    await lanca(service.membros(ATOR, A), 403, "Sem permissão");
    await lanca(service.membros(ATOR, OUTRA), 403, "Você não tem acesso a esta empresa");
    assert.deepEqual(banco.logAcesso, [negado(A, "sem_permissao:membro:gerenciar"), negado(OUTRA, "sem_vinculo")]);
  });
});

describe("EmpresaService.perfil", () => {
  test("lista as empresas pelo membro e lê o grupo de cada uma com a empresa no contexto", async () => {
    const alfa = { ...vinculo(A, "Alfa", ["orcamento:criar"]), grupo: "orcamentista" };
    const beta = vinculo(B, "Beta", ["acervo:ler"]);
    const { banco, service } = montar([alfa, beta]);
    assert.deepEqual(await service.perfil(ATOR), { usuario: USUARIO, empresas: [alfa, beta] });
    assert.deepEqual(banco.contextos, [[ATOR.uid, USUARIO.id, undefined], [ATOR.uid, USUARIO.id, A], [ATOR.uid, USUARIO.id, B]]);
  });

  test("sem empresas: lista vazia sem fixar empresa no contexto", async () => {
    const { banco, service } = montar([]);
    assert.deepEqual(await service.perfil(ATOR), { usuario: USUARIO, empresas: [] });
    assert.equal(banco.contextos.some(([, , empresa]) => empresa), false);
  });
});
