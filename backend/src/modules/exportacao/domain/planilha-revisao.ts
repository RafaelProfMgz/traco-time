import type { LinhaEmitida, RevisaoOrcamento } from "../../acervo/acervo.module";
import type { Linha } from "./exportacao";

export const PERMISSAO_PLANILHA_REVISAO = "orcamento:exportar";
export const ABA_REVISAO = "Revisão";

export const CABECALHO_LINHAS = [
  "Item", "Descrição", "Unidade", "Quantidade", "Preço unitário", "Custo", "Fonte", "Vigência", "Origem", "Situação",
] as const;

const ESTADO: Record<string, string> = { preliminar: "Preliminar", aprovada: "Aprovada" };
const COBERTURA: Record<string, string> = { sem_preco: "Sem preço informado", parcial: "Parcial", completo: "Completa" };
const OCULTO = "oculto: sem permissão para ver preços";

const plural = (n: number, singular: string, varios: string) => `${n} ${n === 1 ? singular : varios}`;

function textoDaCobertura({ cobertura }: RevisaoOrcamento) {
  const total = cobertura.itens_precificados + cobertura.itens_pendentes;
  return `${COBERTURA[cobertura.estado]}: ${cobertura.itens_precificados} de ${plural(total, "item precificado", "itens precificados")}, `
    + plural(cobertura.itens_pendentes, "pendente", "pendentes");
}

function origemDa({ origem }: LinhaEmitida) {
  const partes = [origem.n_obras === null ? origem.estatistica : `${origem.estatistica} de ${plural(origem.n_obras, "obra", "obras")}`];
  if (origem.ajustado) partes.push(origem.justificativa_ajuste ? `ajustado: ${origem.justificativa_ajuste}` : "ajustado");
  for (const item of origem.itens_planilha) partes.push(`${item.obra_nome}, ${item.nome_arquivo}, ${item.aba}, linha ${item.linha}`);
  return partes.join(" · ");
}

/**
 * Linhas da planilha da revisão gravada: identificação, cobertura e totais no topo, depois as linhas, os serviços e as
 * pendências. Valor ausente fica em branco (nunca zero) com o motivo ao lado; sem `preco:ver`, os valores saem em branco.
 */
export function planilhaDaRevisao(revisao: RevisaoOrcamento): Linha[] {
  const precos = revisao.pode_ver_precos;
  const total = (valor: string | null, motivo: string): Linha => (valor !== null ? [valor] : ["", precos ? motivo : OCULTO]);
  const pendentes = new Set(revisao.pendencias.flatMap((p) => (p.tipo === "preco_ausente" && p.linha !== undefined ? [p.linha] : [])));
  const linhas: Linha[] = [
    ["Orçamento", revisao.orcamento_codigo, revisao.titulo],
    ["Revisão", String(revisao.numero), ESTADO[revisao.estado] ?? revisao.estado],
    ["Emitida em", revisao.criada_em, revisao.responsavel.nome ?? ""],
    ["Data-base", revisao.data_base ?? "", ...(revisao.data_base === null ? ["não informada"] : [])],
    ["Cobertura", textoDaCobertura(revisao)],
    ["Custo direto", ...total(revisao.custo_direto, "em aberto: cobertura incompleta")],
    ["Custo direto conhecido", ...total(revisao.custo_direto_conhecido, "nenhum item com preço")],
    ["BDI (%)", revisao.bdi_pct ?? "", ...(revisao.bdi_pct === null ? ["não informado"] : [])],
    ["Preço final", ...total(revisao.preco_final,
      revisao.custo_direto === null ? "em aberto: cobertura incompleta" : "em aberto: BDI não informado")],
    ["Escopo", revisao.escopo ?? ""],
    ["Exclusões", revisao.exclusoes ?? ""],
    ["Premissas", revisao.premissas ?? ""],
    [],
    [...CABECALHO_LINHAS],
    ...revisao.linhas.map((linha): Linha => [
      String(linha.ordem), linha.descricao, linha.unidade, linha.quantidade, linha.preco_unitario ?? "", linha.custo ?? "",
      linha.fonte ?? "", linha.vigencia ?? "", origemDa(linha),
      pendentes.has(linha.ordem) ? "pendente: sem preço" : precos ? "precificado" : "precificado (valor oculto)",
    ]),
  ];
  if (revisao.servicos.length) {
    linhas.push([], ["Serviços"], ["Código", "Quantidade adotada", "Unidade", "Composição", "Versão da composição"]);
    for (const servico of revisao.servicos) {
      const origem = servico.origem as { codigo: string; versao: number; origem: string } | null;
      linhas.push([servico.codigo, String(servico.quantidade_adotada ?? ""), String(servico.unidade ?? ""),
        origem ? `${origem.codigo} (${origem.origem})` : "", origem ? String(origem.versao) : ""]);
    }
  }
  linhas.push([], ["Pendências"]);
  if (!revisao.pendencias.length) linhas.push(["Nenhuma"]);
  for (const p of revisao.pendencias) {
    linhas.push([p.tipo, p.mensagem, p.linha !== undefined ? `linha ${p.linha}` : p.servico ? `serviço ${p.servico}` : ""]);
  }
  return linhas;
}
