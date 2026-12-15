import { expect, type Page, type Request, type Route } from "@playwright/test";

import { apiDeIntegracoes } from "./integracoes-api";

/** Dados fictícios: nenhuma obra, arquivo ou pessoa real. */
export const API = "http://api.traco.e2e";
export const EMPRESA = { id: "0a1b2c3d-0000-4000-8000-00000000000a", nome: "Construtora Fictícia" };
export const USUARIO = { nome: "Pessoa de Teste", email: "pessoa@exemplo.test" };

const obra = (id: number, nome: string, extra: Record<string, unknown>) => ({
  id, nome, tipologia: "Armazém graneleiro", cidade: "Cidade Fictícia", uf: "MT", ano: 2022, status: "revisado",
  area_m2: null, comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, ...extra,
});

export const OBRAS = [
  obra(1, "Armazém Fictício Norte", { area_m2: "4800", capacidade: "60000", fundacao: "Estaca hélice contínua", arquivo: "memorial-norte.pdf" }),
  obra(2, "Armazém Fictício Sul", { area_m2: "5200", capacidade: null, fundacao: "Sapata", arquivo: "memorial-sul.pdf" }),
];

const item = (id: string, descricao: string, unidade: string, quantidade: string, linha: number, arquivo: string) => ({
  id, descricao, unidade, quantidade, custo_unitario: null, nome_arquivo: arquivo, revisao: "R00", aba: "Orçamento", linha,
});

export const DETALHES: Record<string, object> = {
  "1": { ...OBRAS[0], itens: [item("101", "Concreto fck 30 MPa", "m3", "120.5", 12, "orcamento-norte.xlsx"), item("102", "Aço CA-50", "kg", "9800", 13, "orcamento-norte.xlsx")] },
  "2": { ...OBRAS[1], itens: [item("201", "Concreto fck 30 MPa", "m3", "150", 8, "orcamento-sul.xlsx"), item("202", "Telha metálica", "m2", "5400", 9, "orcamento-sul.xlsx")] },
};

export const RESPOSTA_ASSISTENTE = {
  semelhantes: [
    { obra: OBRAS[0], similaridade: 92, comparados: [{ campo: "Área construída", diferenca_pct: 4 }], ausentes: [] },
    { obra: OBRAS[1], similaridade: 71, comparados: [{ campo: "Área construída", diferenca_pct: 13 }], ausentes: ["Capacidade"] },
  ],
  fator_faixa: "0.3",
  entendimento: "Armazém graneleiro de 5.000 m² em Mato Grosso.",
  chaves: { tipologia: "Armazém graneleiro", area: "5000", capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: "MT" },
  resposta: "### Referências\nAs duas obras do acervo são do mesmo porte.",
  modelo: "modelo-teste",
};

export const ABA = {
  documento_id: 7, nome_arquivo: "orcamento-norte.xlsx", aba: "Orçamento", total: 40, pendentes: 30, aprovados: 10, corrigidos: 0, rejeitados: 0, com_alerta: 2,
};

const linhaDaAba = (id: number, linha: number, descricao: string, unidade: string | null, alertas: string[]) => ({
  tabela: "item", id, linha, descricao, unidade, valor: null, quantidade: "10", total: null, status: "pendente", alertas,
});

export type Chamada = { metodo: string; caminho: string; empresa: string | null; corpo: string | null; tipo: string | null };
type Resposta = { status?: number; json?: unknown; corpo?: string | Buffer; tipo?: string };
export type Rota = (r: Request, url: URL) => Resposta | undefined;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, x-empresa-id",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

function rotasPadrao(): Rota[] {
  return [
    apiDeIntegracoes(),
    (r, u) => (u.pathname === "/auth/me" ? { json: { usuario: USUARIO, empresas: [EMPRESA] } } : undefined),
    (r, u) => (u.pathname === "/referencias" ? { json: OBRAS.map(({ id, nome, tipologia, cidade, uf, ano, area_m2, status }) => ({ id, nome, tipologia, cidade, uf, ano, area_m2, status })) } : undefined),
    (r, u) => {
      const id = /^\/referencias\/(\d+)$/.exec(u.pathname)?.[1];
      return id && DETALHES[id] ? { json: DETALHES[id] } : undefined;
    },
    (r, u) => (u.pathname === "/planejamento/assistente" ? { json: RESPOSTA_ASSISTENTE } : undefined),
    (r, u) => (u.pathname === "/planejamento/indicadores" ? { json: { indicadores: [], obras_fora: [] } } : undefined),
    (r, u) => {
      if (u.pathname !== "/exportacao/referencias") return undefined;
      const { formato } = JSON.parse(r.postData() ?? "{}") as { formato?: string };
      return formato === "csv"
        ? { corpo: "\ufeffdescricao;unidade\nConcreto fck 30 MPa;m3\n", tipo: "text/csv; charset=utf-8" }
        : { corpo: Buffer.from("PK\u0003\u0004xlsx-ficticio"), tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    },
    (r, u) => (u.pathname === "/revisao/abas" ? { json: { total: 1, itens: [ABA] } } : undefined),
    (r, u) => {
      if (u.pathname === `/revisao/documentos/7/abas/${encodeURIComponent("Orçamento")}` && r.method() === "GET") {
        return {
          json: {
            resumo: ABA,
            linhas_com_alerta: [linhaDaAba(1, 20, "Item sem unidade", null, ["unidade_desconhecida"]), linhaDaAba(2, 21, "", "m", ["descricao_vazia"])],
            amostra: [linhaDaAba(3, 5, "Concreto fck 30 MPa", "m3", [])],
          },
        };
      }
      if (u.pathname.endsWith("/aprovacao")) {
        const { incluir_alertas: todas } = JSON.parse(r.postData() ?? "{}") as { incluir_alertas?: boolean };
        return { json: { documento_id: 7, aba: "Orçamento", aprovadas: todas ? 30 : 28, ignoradas_com_alerta: todas ? 0 : 2 } };
      }
      return undefined;
    },
  ];
}

function jwt(): string {
  const agora = Math.floor(Date.now() / 1000);
  const parte = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return [
    parte({ alg: "none", typ: "JWT" }),
    parte({
      iss: "https://securetoken.google.com/traco-e2e", aud: "traco-e2e", sub: "usuario-e2e", user_id: "usuario-e2e", email: USUARIO.email,
      auth_time: agora, iat: agora, exp: agora + 3600, firebase: { sign_in_provider: "password", identities: {} },
    }),
    "assinatura",
  ].join(".");
}

/** Firebase Auth simulado: e-mail e senha quaisquer entram; nenhum pedido sai para o Google. */
async function simularFirebase(page: Page) {
  const token = jwt();
  const conta = { localId: "usuario-e2e", email: USUARIO.email, displayName: USUARIO.nome, emailVerified: true, providerUserInfo: [], createdAt: "1700000000000", lastLoginAt: "1700000000000" };
  await page.route("https://identitytoolkit.googleapis.com/**", (route) => {
    const caminho = new URL(route.request().url()).pathname;
    if (caminho.endsWith("accounts:signInWithPassword")) {
      return route.fulfill({ json: { kind: "identitytoolkit#VerifyPasswordResponse", ...conta, idToken: token, refreshToken: "renovacao-e2e", expiresIn: "3600", registered: true } });
    }
    if (caminho.endsWith("accounts:lookup")) return route.fulfill({ json: { users: [conta] } });
    return route.fulfill({ json: {} });
  });
  await page.route("https://securetoken.googleapis.com/**", (route) =>
    route.fulfill({ json: { id_token: token, refresh_token: "renovacao-e2e", expires_in: "3600", user_id: "usuario-e2e", token_type: "Bearer" } }));
  await page.route("https://traco-e2e.firebaseapp.com/**", (route) => route.fulfill({ body: "", contentType: "text/html" }));
  await page.route("https://www.googleapis.com/**", (route) => route.fulfill({ json: {} }));
}

/** API do TRAÇO simulada; `extras` vêm antes das rotas padrão. Rota sem resposta é 404 no formato da API. */
export async function simularApi(page: Page, extras: Rota[] = []) {
  const chamadas: Chamada[] = [];
  const rotas = [...extras, ...rotasPadrao()];
  await simularFirebase(page);
  await page.route(`${API}/**`, async (route: Route) => {
    const r = route.request();
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(r.url());
    expect(r.headers()["authorization"], `${r.method()} ${url.pathname} sem token`).toMatch(/^Bearer .+\..+\..+/);
    chamadas.push({ metodo: r.method(), caminho: url.pathname, empresa: r.headers()["x-empresa-id"] ?? null, corpo: r.postData(), tipo: r.headers()["content-type"] ?? null });
    const resposta = rotas.reduce<Resposta | undefined>((achada, rota) => achada ?? rota(r, url), undefined)
      ?? { status: 404, json: { detail: "Não encontrado" } };
    const corpo = resposta.json !== undefined ? JSON.stringify(resposta.json) : resposta.corpo ?? "";
    return route.fulfill({
      status: resposta.status ?? 200,
      headers: { ...CORS, "content-type": resposta.json !== undefined ? "application/json" : resposta.tipo ?? "text/plain" },
      body: corpo,
    });
  });
  return chamadas;
}

/** Login pela tela, com Firebase e API simulados. */
export async function entrar(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(USUARIO.email);
  await page.getByLabel("Senha", { exact: true }).fill("senha-de-teste-1");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
