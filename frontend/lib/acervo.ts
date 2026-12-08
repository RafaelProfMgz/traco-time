"use client";

import { useEffect, useState } from "react";
import { ApiErro, chamarApi, consultarAcervo } from "@/lib/api";
import type { PoliticaDePreco } from "@/lib/politica-preco";

export type ObraDoAcervo = {
  id: number;
  nome: string;
  tipologia: string;
  cidade: string | null;
  uf: string | null;
  ano: number | null;
  area_m2: string | null;
  status: string;
};

export type OrigemDoAcervo = { nome_arquivo: string; revisao: string | null; aba: string; linha: number };

export type FichaDaObra = ObraDoAcervo & {
  documentos: { id: number; nome_arquivo: string; disciplina: string | null; revisao: string | null; status: string }[];
  itens: (OrigemDoAcervo & {
    id: string;
    descricao: string;
    unidade: string | null;
    quantidade: string | null;
    custo_unitario: string | null;
  })[];
  proximo_offset: number | null;
  pode_ver_precos: boolean;
};

export type OrcamentoDoAcervo = {
  id: string;
  codigo: string;
  titulo: string;
  status: string;
  criado_em: string;
  total: string | null;
  autor: string | null;
  n_itens: number;
  itens_sem_custo: number;
  cliente?: string | null;
};

/** Resposta de GET /referencias: obra com campos de projeto revisados; nulo = não identificado. */
export type ObraDeReferenciaDoAcervo = ObraDoAcervo & {
  comprimento: string | null;
  largura: string | null;
  altura: string | null;
  capacidade: string | null;
  fundacao: string | null;
  arquivo: string | null;
};

export type OrcamentosRecentes = { orcamentos: OrcamentoDoAcervo[]; pode_ver_precos: boolean };

type ObraDeReferencia = { obra_id: number; obra_nome: string };

export type FichaDoOrcamento = OrcamentoDoAcervo & {
  pedido_texto: string | null;
  observacao: string | null;
  /** Hex de 64 caracteres; vai em `rascunho_versao` ao emitir a revisão. */
  rascunho_versao?: string;
  /** Política de preço atual da empresa, aplicada aos cálculos novos. */
  politica_preco?: PoliticaDePreco;
  referencias: (ObraDeReferencia & { similaridade: string | null })[];
  itens: {
    id: string;
    descricao: string;
    unidade: string;
    quantidade: string;
    custo_unitario: string | null;
    /** Estatística usada na quantidade e no custo (media, mediana ou moda). */
    estatistica: string;
    estatistica_custo: string | null;
    /** O orçamentista alterou o valor sugerido. */
    ajustado: boolean;
    /** Quantas obras de referência entraram no cálculo; nulo = não informado. */
    n_obras: number | null;
    origens: (OrigemDoAcervo & ObraDeReferencia & { item_planilha_id: string })[];
  }[];
  pode_ver_precos: boolean;
};

type Consulta<T> = { chave: string; dados: T } | { chave: string; erro: string; ausente: boolean };

export function useConsultaAcervo<T>(empresa: string | undefined, caminho: string) {
  const chave = `${empresa ?? ""}:${caminho}`;
  const [consulta, setConsulta] = useState<Consulta<T> | null>(null);

  useEffect(() => {
    if (!empresa) return;
    const abortar = new AbortController();
    consultarAcervo<T>(empresa, caminho, abortar.signal)
      .then((dados) => {
        if (!abortar.signal.aborted) setConsulta({ chave, dados });
      })
      .catch((causa: unknown) => {
        if (abortar.signal.aborted) return;
        setConsulta({
          chave,
          erro: causa instanceof Error ? causa.message : "Não foi possível consultar os dados.",
          ausente: causa instanceof ApiErro && causa.status === 404,
        });
      });
    return () => abortar.abort();
  }, [chave, empresa, caminho]);

  return consulta?.chave === chave ? consulta : null;
}

const STATUS: Record<string, string> = {
  planejada: "Planejada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
  na_fila: "Na fila",
  processando: "Processando",
  concluido: "Concluído",
  erro: "Erro",
  superado: "Superado",
  rascunho: "Rascunho",
  validado: "Validado",
  enviado: "Enviado",
  aprovado: "Aprovado",
  recusado: "Recusado",
};

export function rotuloStatus(status: string) {
  return STATUS[status] ?? status;
}

export const SITUACOES_DO_ORCAMENTO = ["rascunho", "validado", "enviado", "aprovado", "recusado"] as const;
export type SituacaoDoOrcamento = (typeof SITUACOES_DO_ORCAMENTO)[number];

export type EdicaoDoOrcamento = Partial<{
  titulo: string;
  pedido_texto: string;
  observacao: string;
  status: SituacaoDoOrcamento;
}>;

/** `custo_unitario: null` apaga o custo (fica "não identificado"). */
export type EdicaoDoItem = Partial<{
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
}>;

export type ItemManualDoOrcamento = { descricao: string; unidade: string; quantidade: string; custo_unitario?: string };

const caminhoOrcamento = (id: string) => `/orcamentos/${encodeURIComponent(id)}`;

export function editarOrcamento(empresa: string, id: string, dados: EdicaoDoOrcamento) {
  return chamarApi<FichaDoOrcamento>(empresa, caminhoOrcamento(id), "PATCH", dados);
}

export function editarItemDoOrcamento(empresa: string, id: string, itemId: string, dados: EdicaoDoItem) {
  return chamarApi<FichaDoOrcamento>(empresa, `${caminhoOrcamento(id)}/itens/${encodeURIComponent(itemId)}`, "PATCH", dados);
}

export function adicionarItemAoOrcamento(empresa: string, id: string, dados: ItemManualDoOrcamento) {
  return chamarApi<FichaDoOrcamento>(empresa, `${caminhoOrcamento(id)}/itens`, "POST", dados);
}

export function removerItemDoOrcamento(empresa: string, id: string, itemId: string) {
  return chamarApi<void>(empresa, `${caminhoOrcamento(id)}/itens/${encodeURIComponent(itemId)}`, "DELETE");
}
