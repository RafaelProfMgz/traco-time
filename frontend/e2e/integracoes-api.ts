import type { Categoria, Integracao } from "../lib/integracoes";
import type { Rota } from "./api-simulada";

type Ficha = [id: string, nome: string, fornecedor: string, categoria: Categoria, issue?: number];

const disponiveis: Ficha[] = [
  ["login-google", "Login com Google", "Google", "acesso"],
  ["login-microsoft", "Login com Microsoft", "Microsoft", "acesso"],
  ["onedrive", "Microsoft OneDrive", "Microsoft", "arquivos"],
  ["sinapi", "SINAPI (Caixa)", "Caixa Econômica Federal e IBGE", "precos"],
];
const emDesenvolvimento: Ficha[] = [
  ["google-drive", "Google Drive", "Google", "arquivos", 188],
  ["sharepoint", "SharePoint e pastas de rede", "Microsoft", "arquivos", 187],
  ["google-agenda", "Google Agenda", "Google", "agenda"],
  ["outlook-agenda", "Agenda do Outlook (Microsoft 365)", "Microsoft", "agenda"],
  ["gmail", "Gmail", "Google", "email"],
  ["outlook-email", "E-mail do Outlook (Microsoft 365)", "Microsoft", "email"],
  ["teams", "Microsoft Teams", "Microsoft", "comunicacao", 182],
  ["whatsapp", "WhatsApp Business", "Meta", "comunicacao"],
  ["sso", "SSO corporativo (SAML / Entra ID)", "Microsoft e provedores SAML", "acesso", 193],
  ["sicro", "SICRO (DNIT)", "DNIT", "precos"],
  ["cub", "CUB (Sinduscon)", "Sinduscon", "precos"],
  ["incc", "INCC (FGV)", "FGV", "precos", 176],
  ["cnpj", "Consulta de CNPJ (Receita / BrasilAPI)", "Receita Federal e BrasilAPI", "consulta"],
  ["cep", "Consulta de CEP (ViaCEP)", "ViaCEP", "consulta"],
  ["ibge", "Municípios e UFs (IBGE)", "IBGE", "consulta"],
  ["api-erp", "API para ERP", "TRAÇO", "sistemas", 192],
];
const camposSinapi: Integracao["campos"] = [
  {
    chave: "uf_padrao", rotulo: "UF padrão", tipo: "selecao", obrigatorio: false,
    opcoes: ["GO", "MT", "SP"].map((valor) => ({ valor, rotulo: valor })),
  },
  {
    chave: "regime_padrao", rotulo: "Regime padrão", tipo: "selecao", obrigatorio: true,
    opcoes: [
      { valor: "nao_desonerado", rotulo: "Não desonerado" },
      { valor: "desonerado", rotulo: "Desonerado" },
    ],
  },
];

function ficha([id, nome, fornecedor, categoria, issue]: Ficha, disponivel: boolean): Integracao {
  const sinapi = id === "sinapi";
  const configuracao: Integracao["configuracao"] = sinapi ? { uf_padrao: null, regime_padrao: "nao_desonerado" } : {};
  return {
    id, nome, fornecedor, categoria, issue,
    situacao: disponivel ? "disponivel" : "em_desenvolvimento",
    resumo: sinapi ? "Use preços públicos de referência da construção civil." : `Integração com ${fornecedor}.`,
    descricao: sinapi
      ? "Consulta referências do SINAPI no Projetar. Defina a UF padrão e o regime inicial."
      : `${nome} conecta o TRAÇO aos serviços de ${fornecedor}.`,
    dadosQueSaem: sinapi ? "A consulta usa referências públicas do SINAPI importadas no TRAÇO."
      : disponivel ? `O navegador abre o serviço de ${fornecedor} para autorização.` : "",
    campos: sinapi ? camposSinapi : [],
    ativa: disponivel,
    configuracao,
    padrao: { ativa: disponivel, configuracao },
    atualizado_por_nome: null,
    atualizado_em: null,
  };
}

type Estado = {
  ativa?: boolean;
  configuracao?: Record<string, string | boolean | null>;
};

export function apiDeIntegracoes({
  pode_gerenciar = true,
  estados = {},
}: { pode_gerenciar?: boolean; estados?: Record<string, Estado> } = {}): Rota {
  const integracoes = [
    ...disponiveis.map((item) => ficha(item, true)),
    ...emDesenvolvimento.map((item) => ficha(item, false)),
  ].map((item) => ({ ...item, ...estados[item.id] }));

  return (r, url) => {
    if (r.method() === "GET" && url.pathname === "/integracoes") {
      return { json: { integracoes, pode_gerenciar } };
    }
    const id = /^\/integracoes\/([^/]+)$/.exec(url.pathname)?.[1];
    if (r.method() !== "PUT" || !id) return undefined;
    if (!pode_gerenciar) return { status: 403, json: { detail: "Sem permissão." } };
    const item = integracoes.find((integracao) => integracao.id === id);
    if (!item) return { status: 404, json: { detail: "Integração não encontrada." } };
    const { ativa, configuracao } = r.postDataJSON() as Required<Estado>;
    item.ativa = ativa;
    item.configuracao = configuracao;
    item.atualizado_por_nome = "Pessoa de Teste";
    item.atualizado_em = "2026-12-15T12:30:00Z";
    return { json: item };
  };
}
