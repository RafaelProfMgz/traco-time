// A primeira integração que exigir senhas, tokens ou chaves deve armazená-los cifrados
// e nunca devolver seus valores ao cliente. O catálogo atual só aceita dados sem segredo.
import { REGIMES, UFS } from "../../sinapi/domain/sinapi";

export type Situacao = "disponivel" | "em_desenvolvimento";
export type Categoria = "acesso" | "arquivos" | "agenda" | "email" | "comunicacao" | "precos" | "consulta" | "sistemas";

export type CampoDeConfiguracao =
  | { chave: string; rotulo: string; tipo: "texto" | "url" | "email"; obrigatorio: boolean; ajuda?: string; max: number }
  | { chave: string; rotulo: string; tipo: "selecao"; obrigatorio: boolean; ajuda?: string; opcoes: { valor: string; rotulo: string }[] }
  | { chave: string; rotulo: string; tipo: "booleano"; ajuda?: string };

export type ConfiguracaoIntegracao = Record<string, string | boolean | null>;
export type DefinicaoIntegracao = {
  id: string;
  nome: string;
  fornecedor: string;
  categoria: Categoria;
  situacao: Situacao;
  resumo: string;
  descricao: string;
  dadosQueSaem: string;
  issue?: number;
  campos: CampoDeConfiguracao[];
  padrao: { ativa: boolean; configuracao: ConfiguracaoIntegracao };
};

export const LOGINS_FEDERADOS = {
  "google.com": "login-google",
  "microsoft.com": "login-microsoft",
} as const;

function emDesenvolvimento(
  dados: Pick<DefinicaoIntegracao, "id" | "nome" | "fornecedor" | "categoria" | "resumo" | "descricao" | "issue">,
): DefinicaoIntegracao {
  return { ...dados, situacao: "em_desenvolvimento", campos: [], padrao: { ativa: false, configuracao: {} }, dadosQueSaem: "" };
}

export const CATALOGO: readonly DefinicaoIntegracao[] = [
  {
    id: LOGINS_FEDERADOS["google.com"], nome: "Login com Google", fornecedor: "Google", categoria: "acesso", situacao: "disponivel",
    resumo: "Acesso com uma conta Google.",
    descricao: "Permite que membros entrem nesta empresa usando uma conta Google.",
    dadosQueSaem: "O navegador abre o Google para autenticar a conta. Dados de obras e documentos ficam no TRAÇO.",
    campos: [], padrao: { ativa: true, configuracao: {} },
  },
  {
    id: LOGINS_FEDERADOS["microsoft.com"], nome: "Login com Microsoft", fornecedor: "Microsoft", categoria: "acesso", situacao: "disponivel",
    resumo: "Acesso com uma conta Microsoft.",
    descricao: "Permite que membros entrem nesta empresa usando uma conta Microsoft.",
    dadosQueSaem: "O navegador abre a Microsoft para autenticar a conta. Dados de obras e documentos ficam no TRAÇO.",
    campos: [], padrao: { ativa: true, configuracao: {} },
  },
  {
    id: "onedrive", nome: "Microsoft OneDrive", fornecedor: "Microsoft", categoria: "arquivos", situacao: "disponivel",
    resumo: "Anexe e importe arquivos do OneDrive.",
    descricao: "Abre o seletor da Microsoft para trazer arquivos do OneDrive aos anexos e importações do TRAÇO.",
    dadosQueSaem: "O navegador envia à Microsoft o identificador do arquivo escolhido e a credencial da sessão Microsoft para consultar e baixar o arquivo. O arquivo é trazido para o TRAÇO.",
    campos: [], padrao: { ativa: true, configuracao: {} },
  },
  {
    id: "sinapi", nome: "SINAPI (Caixa)", fornecedor: "Caixa Econômica Federal e IBGE", categoria: "precos", situacao: "disponivel",
    resumo: "Use preços públicos de referência da construção civil.",
    descricao: "Consulta referências do SINAPI no Projetar. Você pode definir a UF usada quando o pedido não informa uma e o regime adotado inicialmente.",
    dadosQueSaem: "A consulta usa referências públicas do SINAPI já importadas no TRAÇO. Dados da empresa e do pedido ficam no TRAÇO.",
    campos: [
      {
        chave: "uf_padrao", rotulo: "UF padrão", tipo: "selecao", obrigatorio: false,
        opcoes: UFS.map((valor) => ({ valor, rotulo: valor })),
      },
      {
        chave: "regime_padrao", rotulo: "Regime padrão", tipo: "selecao", obrigatorio: true,
        opcoes: REGIMES.map((valor) => ({ valor, rotulo: valor === "desonerado" ? "Desonerado" : "Não desonerado" })),
      },
    ],
    padrao: { ativa: true, configuracao: { uf_padrao: null, regime_padrao: "nao_desonerado" } },
  },
  emDesenvolvimento({
    id: "google-drive", nome: "Google Drive", fornecedor: "Google", categoria: "arquivos", issue: 188,
    resumo: "Importe arquivos do Google Drive.", descricao: "Seleção de arquivos no Google Drive para anexos e importações.",
  }),
  emDesenvolvimento({
    id: "sharepoint", nome: "SharePoint e pastas de rede", fornecedor: "Microsoft", categoria: "arquivos", issue: 187,
    resumo: "Acesse arquivos em bibliotecas e pastas da empresa.", descricao: "Importação de documentos do SharePoint e de pastas compartilhadas.",
  }),
  emDesenvolvimento({
    id: "google-agenda", nome: "Google Agenda", fornecedor: "Google", categoria: "agenda", issue: 273,
    resumo: "Acompanhe compromissos no Google Agenda.", descricao: "Integração com o calendário da empresa no Google Agenda.",
  }),
  emDesenvolvimento({
    id: "outlook-agenda", nome: "Agenda do Outlook (Microsoft 365)", fornecedor: "Microsoft", categoria: "agenda", issue: 274,
    resumo: "Acompanhe compromissos no calendário do Outlook.", descricao: "Integração com o calendário da empresa no Microsoft 365.",
  }),
  emDesenvolvimento({
    id: "gmail", nome: "Gmail", fornecedor: "Google", categoria: "email", issue: 275,
    resumo: "Conecte o e-mail da empresa no Gmail.", descricao: "Integração com contas de e-mail do Gmail.",
  }),
  emDesenvolvimento({
    id: "outlook-email", nome: "E-mail do Outlook (Microsoft 365)", fornecedor: "Microsoft", categoria: "email", issue: 276,
    resumo: "Conecte o e-mail da empresa no Outlook.", descricao: "Integração com caixas de e-mail do Microsoft 365.",
  }),
  emDesenvolvimento({
    id: "teams", nome: "Microsoft Teams", fornecedor: "Microsoft", categoria: "comunicacao", issue: 182,
    resumo: "Conecte os canais de trabalho do Teams.", descricao: "Integração com os canais de comunicação da empresa no Microsoft Teams.",
  }),
  emDesenvolvimento({
    id: "whatsapp", nome: "WhatsApp Business", fornecedor: "Meta", categoria: "comunicacao", issue: 277,
    resumo: "Conecte o WhatsApp da empresa.", descricao: "Integração com o canal comercial do WhatsApp Business.",
  }),
  emDesenvolvimento({
    id: "sso", nome: "SSO corporativo (SAML / Entra ID)", fornecedor: "Microsoft e provedores SAML", categoria: "acesso", issue: 193,
    resumo: "Use o login corporativo da empresa.", descricao: "Acesso com o provedor de identidade corporativo por SAML ou Microsoft Entra ID.",
  }),
  emDesenvolvimento({
    id: "sicro", nome: "SICRO (DNIT)", fornecedor: "DNIT", categoria: "precos", issue: 278,
    resumo: "Consulte custos de obras de infraestrutura.", descricao: "Uso de referências do Sistema de Custos Referenciais de Obras nos orçamentos.",
  }),
  emDesenvolvimento({
    id: "cub", nome: "CUB (Sinduscon)", fornecedor: "Sinduscon", categoria: "precos", issue: 279,
    resumo: "Consulte o Custo Unitário Básico da construção.", descricao: "Uso de referências do CUB publicadas pelos sindicatos da construção civil.",
  }),
  emDesenvolvimento({
    id: "incc", nome: "INCC (FGV)", fornecedor: "FGV", categoria: "precos", issue: 176,
    resumo: "Acompanhe a variação dos custos da construção.", descricao: "Consulta ao Índice Nacional de Custo da Construção.",
  }),
  emDesenvolvimento({
    id: "cnpj", nome: "Consulta de CNPJ (Receita / BrasilAPI)", fornecedor: "Receita Federal e BrasilAPI", categoria: "consulta", issue: 280,
    resumo: "Consulte dados cadastrais de empresas.", descricao: "Consulta aos dados públicos de pessoas jurídicas pelo CNPJ.",
  }),
  emDesenvolvimento({
    id: "cep", nome: "Consulta de CEP (ViaCEP)", fornecedor: "ViaCEP", categoria: "consulta", issue: 281,
    resumo: "Busque endereços pelo CEP.", descricao: "Consulta de logradouro, bairro, município e UF a partir do CEP.",
  }),
  emDesenvolvimento({
    id: "ibge", nome: "Municípios e UFs (IBGE)", fornecedor: "IBGE", categoria: "consulta", issue: 282,
    resumo: "Consulte nomes e códigos oficiais de localidades.", descricao: "Consulta à lista de municípios e unidades da federação do IBGE.",
  }),
  emDesenvolvimento({
    id: "api-erp", nome: "API para ERP", fornecedor: "TRAÇO", categoria: "sistemas", issue: 192,
    resumo: "Conecte o sistema de gestão da empresa.", descricao: "Integração com sistemas de gestão empresarial por meio da API do TRAÇO.",
  }),
];

export function definicao(id: string): DefinicaoIntegracao | undefined {
  return CATALOGO.find((item) => item.id === id);
}

function erroDoCampo(campo: CampoDeConfiguracao, valor: unknown): string | undefined {
  if (campo.tipo === "booleano") return typeof valor === "boolean" ? undefined : "Informe um valor booleano.";
  if (valor == null || (typeof valor === "string" && !valor.trim())) {
    return campo.obrigatorio ? "Preencha este campo." : undefined;
  }
  if (typeof valor !== "string") return "Informe um texto.";
  if (campo.tipo === "selecao") {
    return campo.opcoes.some((opcao) => opcao.valor === valor) ? undefined : "Escolha uma opção válida.";
  }
  if (valor.length > campo.max) return `Use até ${campo.max} caracteres.`;
  if (campo.tipo === "url") {
    const url = URL.parse(valor);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return "Informe uma URL válida.";
  }
  if (campo.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor)) return "Informe um e-mail válido.";
}

/** Valida as chaves e os valores enviados segundo os campos publicados no catálogo. */
export function validarConfiguracao(def: DefinicaoIntegracao, config: Record<string, unknown>): Record<string, string> {
  const erros = new Map<string, string>();
  for (const chave of Object.keys(config)) {
    if (!def.campos.some((campo) => campo.chave === chave)) erros.set(chave, "Campo desconhecido.");
  }
  for (const campo of def.campos) {
    const erro = erroDoCampo(campo, Object.hasOwn(config, campo.chave) ? config[campo.chave] : undefined);
    if (erro) erros.set(campo.chave, erro);
  }
  return Object.fromEntries(erros);
}
