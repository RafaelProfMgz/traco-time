import { chamarApi, consultarAcervo } from "@/lib/api";

export const FONTES_DE_PRECO = ["tabela_propria", "fornecedor", "cotacao_externa", "sinapi"] as const;
export type FonteDePreco = (typeof FONTES_DE_PRECO)[number];

export const ROTULOS_DA_FONTE: Record<FonteDePreco, string> = {
  tabela_propria: "Tabela própria",
  fornecedor: "Fornecedor",
  cotacao_externa: "Cotação externa",
  sinapi: "SINAPI",
};

export const DETALHES_DA_FONTE: Record<FonteDePreco, string> = {
  tabela_propria: "Preços importados e revisados da construtora, na última vigência até a data-base.",
  fornecedor: "Preços cadastrados por fornecedor. O preferido vem antes dos demais.",
  cotacao_externa: "Ainda sem provedor ativo: cede à próxima fonte, com aviso na linha.",
  sinapi: "Referência pública. Sem UF e regime no cálculo, cede à próxima fonte com aviso.",
};

/** `GET /politica-preco`: sem política salva, `padrao` é verdadeiro e `fontes` é a ordem padrão. */
export type PoliticaDePreco = {
  fontes: FonteDePreco[];
  /** `razao_social` vem `null` para quem não tem `fornecedor:ver`. */
  fornecedor_preferido: { id: string; razao_social: string | null; ativo: boolean } | null;
  padrao: boolean;
  atualizada_em: string | null;
};

/** Fontes na ordem da tela, cada uma habilitada ou não: as habilitadas vêm na ordem da política, as demais depois. */
export type FonteNaTela = { fonte: FonteDePreco; habilitada: boolean };

export function fontesNaTela(politica: Pick<PoliticaDePreco, "fontes">): FonteNaTela[] {
  const resto = FONTES_DE_PRECO.filter((f) => !politica.fontes.includes(f));
  return [
    ...politica.fontes.map((fonte) => ({ fonte, habilitada: true })),
    ...resto.map((fonte) => ({ fonte, habilitada: false })),
  ];
}

/** Troca a fonte de lugar com a vizinha (`-1` sobe, `1` desce); fora dos limites, nada muda. */
export function moverFonte(lista: FonteNaTela[], indice: number, direcao: -1 | 1): FonteNaTela[] {
  const destino = indice + direcao;
  if (destino < 0 || destino >= lista.length) return lista;
  const nova = [...lista];
  [nova[indice], nova[destino]] = [nova[destino], nova[indice]];
  return nova;
}

/** Corpo do `PUT /politica-preco`, ou a mensagem que impede salvar. */
export function pedidoDaPolitica(
  lista: FonteNaTela[],
  fornecedorPreferido: string,
): { fontes: FonteDePreco[]; fornecedor_preferido_id: string | null } | { erro: string } {
  const fontes = lista.filter((f) => f.habilitada).map((f) => f.fonte);
  if (!fontes.length) return { erro: "Habilite ao menos uma fonte de preço." };
  if (fornecedorPreferido && !fontes.includes("fornecedor")) {
    return { erro: "Habilite a fonte Fornecedor para ter um fornecedor preferido, ou escolha \"Nenhum\"." };
  }
  return { fontes, fornecedor_preferido_id: fornecedorPreferido || null };
}

export function obterPolitica(empresa: string, signal?: AbortSignal) {
  return consultarAcervo<PoliticaDePreco>(empresa, "/politica-preco", signal);
}

export function gravarPolitica(empresa: string, pedido: { fontes: FonteDePreco[]; fornecedor_preferido_id: string | null }) {
  return chamarApi<PoliticaDePreco>(empresa, "/politica-preco", "PUT", pedido);
}

export const PREFERIDO_SEM_NOME = "fornecedor preferido definido";

/** Resumo de uma linha para o orçamento: "Tabela própria → Fornecedor (preferido: X)". */
export function resumoDaPolitica(politica: PoliticaDePreco): string {
  const ordem = politica.fontes.map((f) => ROTULOS_DA_FONTE[f] ?? f).join(" → ");
  const nome = politica.fornecedor_preferido?.razao_social;
  const preferido = !politica.fornecedor_preferido ? "" : nome ? ` (preferido: ${nome})` : ` (${PREFERIDO_SEM_NOME})`;
  return `${ordem}${preferido}${politica.padrao ? " · ordem padrão" : ""}`;
}
