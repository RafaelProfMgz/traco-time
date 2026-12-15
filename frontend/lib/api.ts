import type { PlanoDaEmpresa } from "@/lib/empresa";

export const firebaseLocal = process.env.NODE_ENV === "development";
const URL_API = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || (firebaseLocal ? "http://localhost:8000" : undefined);
const CHAVE_FIREBASE = firebaseLocal ? "demo-traco" : process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
const PROJETO_FIREBASE = firebaseLocal ? "demo-traco" : process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const DOMINIO_AUTH_FIREBASE =
  (!firebaseLocal && process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN) ||
  (PROJETO_FIREBASE ? `${PROJETO_FIREBASE}.firebaseapp.com` : undefined);

export const firebaseConfigurado = Boolean(CHAVE_FIREBASE);

type AuthFirebase = import("firebase/auth").Auth;
let authFirebase: Promise<AuthFirebase> | null = null;
let sessaoIniciada = false;

/**
 * Firebase Auth com a sessão guardada pelo próprio SDK (IndexedDB do navegador). O SDK renova o
 * ID token (validade de 1 h) com o refresh token; o app nunca grava o token por conta própria.
 */
function obterAuth(): Promise<AuthFirebase> {
  authFirebase ??= (async () => {
    const { getApps, initializeApp } = await import("firebase/app");
    const {
      browserLocalPersistence, browserPopupRedirectResolver, connectAuthEmulator,
      indexedDBLocalPersistence, initializeAuth,
    } = await import("firebase/auth");
    const app = getApps()[0] ?? initializeApp({
      apiKey: CHAVE_FIREBASE,
      authDomain: DOMINIO_AUTH_FIREBASE,
      projectId: PROJETO_FIREBASE,
    });
    const auth = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    if (firebaseLocal) connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    return auth;
  })();
  return authFirebase;
}

/** ID token válido do usuário logado; o SDK troca por um novo quando está para expirar. */
async function tokenDaSessao(): Promise<string | null> {
  if (!firebaseConfigurado || !sessaoIniciada) return null;
  const { currentUser } = await obterAuth();
  return currentUser ? currentUser.getIdToken() : null;
}

export type EmpresaDaBusca = { id: string; nome: string };

export type Perfil = {
  usuario: { nome: string | null; email: string };
  empresas: EmpresaDaBusca[];
};

export type ItemDaBusca = {
  id: string;
  obra_id: number;
  obra_nome: string;
  nome_arquivo: string;
  revisao: string | null;
  aba: string;
  linha: number;
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
  insumo_codigo: string | null;
  insumo_nome: string | null;
};

export type ResultadoDaBusca = { itens: ItemDaBusca[]; proximo_offset: number | null };

export class ApiErro extends Error {
  constructor(public readonly status: number, mensagem: string, public readonly detalhe?: unknown) {
    super(mensagem);
  }
}

export const LOGIN_BLOQUEADO_NA_EMPRESA = "Sua empresa não permite entrar com esta conta. Use outro método de login.";

async function api<T>(
  caminho: string,
  opcoes: RequestInit = {},
  token?: string,
  leitura: "json" | "arquivo" = "json",
): Promise<T> {
  if (!URL_API) throw new Error("O endereço da API do TRAÇO precisa ser configurado.");
  const idToken = token ?? (await tokenDaSessao());
  if (!idToken) throw new Error("Entre com a sua conta do TRAÇO para consultar o acervo.");

  const headers = new Headers(opcoes.headers);
  headers.set("Authorization", `Bearer ${idToken}`);
  let resposta: Response;
  try {
    resposta = await fetch(`${URL_API}${caminho}`, { ...opcoes, headers, cache: "no-store" });
  } catch {
    throw new Error("Não foi possível conectar à API do TRAÇO.");
  }
  if (resposta.status === 401) {
    if (!token && sessaoIniciada) await redirecionarSessaoExpirada();
    throw new ApiErro(401, "Sessão expirada. Entre novamente.");
  }
  if (resposta.status === 403) {
    const corpo = (await resposta.json().catch(() => null)) as { detail?: unknown } | null;
    if (corpo?.detail === LOGIN_BLOQUEADO_NA_EMPRESA) throw new ApiErro(403, LOGIN_BLOQUEADO_NA_EMPRESA);
    const gravacao = (opcoes.method ?? "GET").toUpperCase() !== "GET";
    throw new ApiErro(
      403,
      gravacao
        ? "Seu perfil não tem permissão para esta ação. Peça a um administrador da empresa."
        : "Você não tem acesso a esta empresa ou acervo.",
    );
  }
  if (resposta.status === 404) throw new ApiErro(404, "Registro não encontrado nesta empresa.");
  if ([400, 409, 422, 503].includes(resposta.status)) {
    const corpo = (await resposta.json().catch(() => null)) as { detail?: unknown } | null;
    throw new ApiErro(
      resposta.status,
      typeof corpo?.detail === "string"
        ? corpo.detail
        : resposta.status === 503 ? "Serviço temporariamente indisponível." : "Dados inválidos. Confira e tente de novo.",
      corpo?.detail,
    );
  }
  if (!resposta.ok) throw new Error("Não foi possível concluir a operação.");
  if (resposta.status === 204) return undefined as T;
  if (leitura === "arquivo") return (await resposta.blob()) as T;
  return (await resposta.json()) as T;
}

export async function autenticar(email: string, senha: string, criarContaLocal = false): Promise<Perfil> {
  if (!firebaseConfigurado) throw new Error("O acesso por Firebase precisa ser configurado.");
  const cadastrar = criarContaLocal && firebaseLocal;
  const auth = await obterAuth();
  const { createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import("firebase/auth");
  let idToken: string;
  try {
    const { user } = cadastrar
      ? await createUserWithEmailAndPassword(auth, email, senha)
      : await signInWithEmailAndPassword(auth, email, senha);
    idToken = await user.getIdToken();
  } catch {
    throw new Error(cadastrar
      ? "Não foi possível criar a conta local. Se ela já existir, entre com sua senha."
      : "Não foi possível entrar. Confira o e-mail e a senha.");
  }
  return iniciarSessao(idToken);
}

export async function enviarRedefinicaoDeSenha(email: string): Promise<void> {
  if (!firebaseConfigurado) throw new Error("O acesso por Firebase precisa ser configurado.");
  const auth = await obterAuth();
  const { sendPasswordResetEmail } = await import("firebase/auth");
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (erro) {
    const codigo = (erro as { code?: string }).code;
    // A confirmação é igual para contas existentes e desconhecidas.
    if (codigo !== "auth/user-not-found" && codigo !== "auth/user-disabled") {
      throw new Error("Não foi possível solicitar o link. Tente novamente em alguns instantes.");
    }
  }
}

const ERROS_CADASTRO: Record<string, string> = {
  "auth/email-already-in-use": "Já existe uma conta com este e-mail. Volte e entre com a sua senha.",
  "auth/invalid-email": "E-mail inválido.",
  "auth/weak-password": "Senha fraca. Use pelo menos 8 caracteres, com letras e números.",
  "auth/operation-not-allowed": "O cadastro por e-mail e senha não está habilitado no Firebase.",
  "auth/too-many-requests": "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
};

/** Cria a conta no Firebase (e-mail e senha), grava o nome e valida a sessão na API. */
export async function cadastrarComSenha(nome: string, email: string, senha: string): Promise<Perfil> {
  if (!firebaseConfigurado) throw new Error("O acesso por Firebase precisa ser configurado.");
  const auth = await obterAuth();
  const { createUserWithEmailAndPassword, updateProfile } = await import("firebase/auth");
  let idToken: string;
  try {
    const { user } = await createUserWithEmailAndPassword(auth, email, senha);
    await updateProfile(user, { displayName: nome });
    // Token novo, que já traz o nome para a API.
    idToken = await user.getIdToken(true);
  } catch (erro) {
    const codigo = (erro as { code?: string }).code ?? "";
    throw new Error(ERROS_CADASTRO[codigo] ?? "Não foi possível criar a conta. Tente novamente.");
  }
  return iniciarSessao(idToken);
}

export type CadastroPendente = { nome: string | null; email: string; via: "senha" | Provedor };

let cadastroPendente: CadastroPendente | null = null;

async function iniciarSessao(idToken: string): Promise<Perfil> {
  const perfil = await api<Perfil>("/auth/me", {}, idToken);
  sessaoIniciada = true;
  limparCadastroPendente();
  return perfil;
}

/** Retoma a sessão guardada pelo Firebase (ex.: depois de recarregar a página). */
export async function restaurarSessao(): Promise<Perfil | null> {
  if (!firebaseConfigurado || !URL_API) return null;
  const auth = await obterAuth();
  await auth.authStateReady();
  if (!auth.currentUser) return null;
  try {
    return await iniciarSessao(await auth.currentUser.getIdToken());
  } catch (error) {
    if (error instanceof ApiErro && error.status === 401) await redirecionarSessaoExpirada();
    throw error;
  }
}

export async function encerrarSessao() {
  sessaoIniciada = false;
  limparCadastroPendente();
  if (authFirebase) {
    const [auth, { signOut }] = await Promise.all([authFirebase, import("firebase/auth")]);
    await signOut(auth);
  }
}

async function redirecionarSessaoExpirada() {
  if (typeof window === "undefined") return;
  try {
    await encerrarSessao();
  } finally {
    window.location.replace("/401");
  }
}

/** Quem entrou mas ainda não tem empresa vai completar o cadastro em /cadastro. */
export function guardarCadastroPendente(dados: CadastroPendente) {
  cadastroPendente = dados;
}

export function lerCadastroPendente(): CadastroPendente | null {
  return sessaoIniciada ? cadastroPendente : null;
}

export function limparCadastroPendente() {
  cadastroPendente = null;
}

export type Provedor = "google" | "microsoft";

function erroDoProvedor(erro: unknown, provedor: Provedor): Error {
  const codigo = (erro as { code?: string }).code ?? "";
  if (codigo === "auth/popup-closed-by-user" || codigo === "auth/cancelled-popup-request") {
    return new Error("Login cancelado.");
  }
  if (codigo === "auth/operation-not-allowed") {
    return new Error(`O login com ${provedor === "google" ? "Google" : "Microsoft"} não está habilitado no Firebase.`);
  }
  if (codigo === "auth/popup-blocked") return new Error("O navegador bloqueou a janela de login. Permita pop-ups e tente de novo.");
  if (codigo === "auth/unauthorized-domain") return new Error("Este endereço não está autorizado no Firebase para login.");
  return new Error("Não foi possível entrar. Tente novamente.");
}

/**
 * Login com Google ou Microsoft. Numa aba do navegador, abre a janela do provedor (popup).
 * No app instalado, popup não é confiável (principalmente no iPhone): a página vai até o provedor
 * e volta; a função devolve `null` e o resultado chega por `concluirLoginComProvedor` na volta.
 */
export async function autenticarComProvedor(provedor: Provedor): Promise<Perfil | null> {
  if (!CHAVE_FIREBASE || !DOMINIO_AUTH_FIREBASE) {
    throw new Error("O acesso por Google ou Microsoft precisa ser configurado.");
  }
  const auth = await obterAuth();
  const { GoogleAuthProvider, OAuthProvider, signInWithPopup, signInWithRedirect } = await import("firebase/auth");
  const { appInstalado } = await import("@/lib/instalacao");
  const provider = provedor === "google" ? new GoogleAuthProvider() : new OAuthProvider("microsoft.com");

  let idToken: string;
  try {
    if (appInstalado()) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    const credencial = await signInWithPopup(auth, provider);
    idToken = await credencial.user.getIdToken();
  } catch (erro) {
    throw erroDoProvedor(erro, provedor);
  }
  return iniciarSessao(idToken);
}

/** Na volta do login por redirecionamento, inicia a sessão. Sem redirecionamento pendente, devolve `null`. */
export async function concluirLoginComProvedor(): Promise<{ perfil: Perfil; provedor: Provedor } | null> {
  if (!CHAVE_FIREBASE || !DOMINIO_AUTH_FIREBASE) return null;
  const auth = await obterAuth();
  const { getRedirectResult } = await import("firebase/auth");
  let resultado: Awaited<ReturnType<typeof getRedirectResult>>;
  try {
    resultado = await getRedirectResult(auth);
  } catch (erro) {
    throw erroDoProvedor(erro, "google");
  }
  if (!resultado) return null;
  const provedor: Provedor = resultado.providerId === "microsoft.com" ? "microsoft" : "google";
  return { perfil: await iniciarSessao(await resultado.user.getIdToken()), provedor };
}

export type EnderecoDaEmpresa = {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string;
  cidade: string;
  uf: string;
};

export type NovaEmpresa = {
  nome: string;
  cnpj?: string;
  endereco?: EnderecoDaEmpresa;
  termos_versao?: string;
  plano?: string;
};

export async function listarPlanos(signal: AbortSignal): Promise<PlanoDaEmpresa[]> {
  if (!URL_API) throw new Error("O endereço da API do TRAÇO precisa ser configurado.");
  const resposta = await fetch(`${URL_API}/planos`, { signal, cache: "no-store" });
  if (!resposta.ok) throw new Error("Não foi possível carregar os planos.");
  return resposta.json() as Promise<PlanoDaEmpresa[]>;
}

export function criarEmpresa(dados: NovaEmpresa | string): Promise<EmpresaDaBusca> {
  const corpo = typeof dados === "string" ? { nome: dados } : dados;
  return api("/empresas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

/** Chamada à API na empresa ativa: JSON (objeto), upload (FormData) ou sem corpo (DELETE). */
export function chamarApi<T>(
  empresa: string,
  caminho: string,
  metodo: "POST" | "PATCH" | "PUT" | "DELETE",
  corpo?: object | FormData,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = { "X-Empresa-Id": empresa };
  let body: BodyInit | undefined;
  if (corpo === undefined || corpo instanceof FormData) body = corpo;
  else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(corpo);
  }
  return api(caminho, { method: metodo, headers, body, signal });
}

/** Leitura fora de empresa (central administrativa da plataforma): sem `X-Empresa-Id`. */
export function consultarPlataforma<T>(caminho: string, signal?: AbortSignal): Promise<T> {
  return api(caminho, { signal });
}

export function consultarAcervo<T>(empresa: string, caminho: string, signal?: AbortSignal): Promise<T> {
  return api(caminho, { headers: { "X-Empresa-Id": empresa }, signal });
}

export function buscarItens(
  empresa: string,
  termo: string,
  obra: string,
  offset: number,
): Promise<ResultadoDaBusca> {
  const parametros = new URLSearchParams({ q: termo, offset: String(offset) });
  if (obra) parametros.set("obra_id", obra);
  return api(`/busca/itens?${parametros}`, { headers: { "X-Empresa-Id": empresa } });
}

/** GET que devolve um arquivo (modelo de planilha) em vez de JSON. */
export function obterArquivo(empresa: string, caminho: string): Promise<Blob> {
  return api(caminho, { headers: { "X-Empresa-Id": empresa } }, undefined, "arquivo");
}

/** POST que devolve um arquivo (XLSX, CSV) em vez de JSON. */
export function baixarArquivo(empresa: string, caminho: string, corpo: object): Promise<Blob> {
  return api(caminho, {
    method: "POST",
    headers: { "X-Empresa-Id": empresa, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  }, undefined, "arquivo");
}

export type RespostaDaAjuda = {
  resposta: string;
  origem: "ia" | "artigos";
  artigos: { id: string; titulo: string; rota: string | null }[];
};

/** Dúvida sobre o uso do sistema (POST /ajuda/perguntar). Não envia empresa: a ajuda não lê dados do acervo. */
export function perguntarAjuda(
  pergunta: string,
  historico: { papel: "usuario" | "assistente"; texto: string }[],
  tela: string,
  signal?: AbortSignal,
): Promise<RespostaDaAjuda> {
  return api("/ajuda/perguntar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pergunta, historico, tela }),
    signal,
  });
}
