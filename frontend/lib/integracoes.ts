import { useConsultaAcervo } from "@/lib/acervo";
import { chamarApi } from "@/lib/api";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { normalizar } from "@/lib/historico";

export const CATEGORIAS = {
  acesso: "Acesso",
  arquivos: "Arquivos",
  agenda: "Agenda",
  email: "E-mail",
  comunicacao: "Comunicação",
  precos: "Preços e referências",
  consulta: "Consulta de dados",
  sistemas: "Sistemas",
} as const;

export type Categoria = keyof typeof CATEGORIAS;
type Situacao = "disponivel" | "em_desenvolvimento";
export type SituacaoNaTela = "ativa" | "desligada" | "em_desenvolvimento";
type Filtro = { busca: string; categoria: string; situacao: "" | SituacaoNaTela };

type Campo = { chave: string; rotulo: string; ajuda?: string };

export type CampoDeConfiguracao = Campo & (
  | { tipo: "texto" | "url" | "email"; obrigatorio: boolean; max: number }
  | { tipo: "selecao"; obrigatorio: boolean; opcoes: { valor: string; rotulo: string }[] }
  | { tipo: "booleano" }
);

export type Configuracao = Record<string, string | boolean | null>;
type Alteracao = { ativa: boolean; configuracao: Configuracao };

export type Integracao = Alteracao & {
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
  padrao: Alteracao;
  atualizado_em: string | null;
  atualizado_por_nome: string | null;
};

export type CatalogoDeIntegracoes = { integracoes: Integracao[]; pode_gerenciar: boolean };

const CAMINHO = "/integracoes";

export function useIntegracoes() {
  const empresa = empresaAtiva(useSessao())?.id;
  return useConsultaAcervo<CatalogoDeIntegracoes>(empresa, CAMINHO);
}

export function salvarIntegracao(empresa: string, id: string, corpo: Alteracao) {
  return chamarApi<Integracao>(empresa, `${CAMINHO}/${encodeURIComponent(id)}`, "PUT", corpo);
}

export function situacaoNaTela(item: Integracao): SituacaoNaTela {
  if (item.situacao === "em_desenvolvimento") return "em_desenvolvimento";
  return item.ativa ? "ativa" : "desligada";
}

const textoDaBusca = (texto: string) => normalizar(texto).replace(/[^a-z0-9]/g, "");

export function filtrarIntegracoes(lista: Integracao[], { busca, categoria, situacao }: Filtro) {
  const termo = textoDaBusca(busca);
  return lista.filter((item) =>
    (!categoria || item.categoria === categoria)
    && (!situacao || situacaoNaTela(item) === situacao)
    && (!termo || [item.id, item.nome, item.fornecedor, item.resumo, CATEGORIAS[item.categoria]]
      .some((texto) => textoDaBusca(texto).includes(termo))),
  );
}

export function agruparPorCategoria(lista: Integracao[]) {
  return (Object.keys(CATEGORIAS) as Categoria[])
    .map((categoria) => ({ categoria, itens: lista.filter((item) => item.categoria === categoria) }))
    .filter(({ itens }) => itens.length > 0);
}

function erroNoCampo(campo: CampoDeConfiguracao, valor: unknown): string | undefined {
  if (campo.tipo === "booleano") {
    return typeof valor === "boolean" ? undefined : "Informe um valor booleano.";
  }
  if (valor === undefined || valor === null || (typeof valor === "string" && !valor.trim())) {
    return campo.obrigatorio ? "Preencha este campo." : undefined;
  }
  if (typeof valor !== "string") return "Informe um texto.";
  if (campo.tipo === "selecao") {
    return campo.opcoes.some((opcao) => opcao.valor === valor) ? undefined : "Escolha uma opção válida.";
  }
  if (valor.length > campo.max) return `Use até ${campo.max} caracteres.`;
  if (campo.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor)) return "Informe um e-mail válido.";
  if (campo.tipo === "url") {
    try {
      const { protocol } = new URL(valor);
      if (protocol === "http:" || protocol === "https:") return undefined;
    } catch {
      // O mesmo erro vale para endereços malformados e protocolos diferentes de HTTP(S).
    }
    return "Informe uma URL válida.";
  }
}

export function validarFormulario(campos: CampoDeConfiguracao[], valores: Record<string, unknown>): Record<string, string> {
  const chaves = new Set(campos.map(({ chave }) => chave));
  const erros: [string, string][] = Object.keys(valores)
    .filter((chave) => !chaves.has(chave))
    .map((chave) => [chave, "Campo desconhecido."]);
  for (const campo of campos) {
    const erro = erroNoCampo(campo, Object.hasOwn(valores, campo.chave) ? valores[campo.chave] : undefined);
    if (erro) erros.push([campo.chave, erro]);
  }
  return Object.fromEntries(erros);
}

export function houveMudanca(item: Integracao, valores: Configuracao, ativa: boolean) {
  if (ativa !== item.ativa) return true;
  const chaves = new Set([...Object.keys(item.configuracao), ...Object.keys(valores)]);
  return [...chaves].some((chave) => (item.configuracao[chave] ?? null) !== (valores[chave] ?? null));
}
