import { mascararPrecosDeServico } from "./mascara-de-precos";
import { arredondarSignificativos, lerDecimalExato, multiplicar, quantizar, somar } from "./decimal-exato";
import { comLimite, totalDoRascunho } from "./orcamento";

export const ESTADOS_REVISAO = ["preliminar", "aprovada"] as const;
export type EstadoRevisao = typeof ESTADOS_REVISAO[number];

export const ESTADOS_COBERTURA = ["sem_preco", "parcial", "completo"] as const;
export type EstadoCobertura = typeof ESTADOS_COBERTURA[number];

/** `historico`: média, mediana ou moda das obras de referência. `manual`: digitado pelo orçamentista. */
export const FONTES_DA_LINHA = ["historico", "manual", "tabela_propria", "fornecedor", "sinapi"] as const;
export type FonteDaLinha = typeof FONTES_DA_LINHA[number];

export const MAXIMO_SERVICOS = 50;

/** Item da planilha de obra que deu origem à linha do rascunho. */
export interface ItemDePlanilha {
  nome_arquivo: string;
  revisao: string | null;
  aba: string;
  linha: number;
  item_planilha_id: string;
  obra_id: number;
  obra_nome: string;
}

/** Linha do rascunho como está no banco no momento da emissão, com o custo verdadeiro (sem a máscara de preço). */
export interface LinhaDoRascunho {
  planejamento?: OrigemDeLinhaCalculada | null;
  item_id: string;
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
  estatistica: string;
  estatistica_custo: string | null;
  ajustado: boolean;
  justificativa_ajuste: string | null;
  n_obras: number | null;
  origens: ItemDePlanilha[];
}

export interface OrigemDeLinhaCalculada {
  servico_codigo: string;
  item_codigo: string;
  fonte: FonteDaLinha | null;
  vigencia: string | null;
  custo: string | null;
}

export interface OrigemDaLinha {
  planejamento?: Omit<OrigemDeLinhaCalculada, "custo">;
  item_id: string;
  estatistica: string;
  estatistica_custo: string | null;
  n_obras: number | null;
  ajustado: boolean;
  justificativa_ajuste: string | null;
  itens_planilha: ItemDePlanilha[];
}

export interface LinhaEmitida {
  ordem: number;
  descricao: string;
  unidade: string;
  quantidade: string;
  preco_unitario: string | null;
  custo: string | null;
  fonte: FonteDaLinha | null;
  vigencia: string | null;
  origem: OrigemDaLinha;
}

export interface Pendencia {
  tipo: string;
  mensagem: string;
  linha?: number;
  servico?: string;
}

export interface Cobertura {
  estado: EstadoCobertura;
  itens_precificados: number;
  itens_pendentes: number;
}

/** Serviço calculado na etapa E3, copiado como veio (composição, versão, coeficientes, insumos e horas). */
export interface ServicoEmitido {
  codigo: string;
  pendencias: { tipo: string; mensagem: string }[];
  [campo: string]: unknown;
}

interface PrecoCalculado {
  codigo: string;
  unidade: string;
  preco_unitario: string | null;
  custo: string | null;
  fonte: FonteDaLinha | null;
  vigencia: string | null;
}

export interface ServicoComPrecoGravado extends ServicoEmitido {
  quantidade_adotada: string | null;
  origem: { descricao: string } | null;
  preco_composicao: PrecoCalculado | null;
  insumos: (PrecoCalculado & { descricao: string; quantidade: string; entra_no_custo: boolean })[];
}

export interface CalculoVinculavel {
  data_base: string;
  geracao_id: string;
  servicos: ServicoComPrecoGravado[];
  pode_ver_precos: boolean;
}

export function linhasDoServico(servico: ServicoComPrecoGravado) {
  const linhas = servico.preco_composicao
    ? [{ ...servico.preco_composicao, descricao: servico.origem?.descricao ?? servico.codigo, quantidade: servico.quantidade_adotada }]
    : servico.insumos.filter(({ entra_no_custo }) => entra_no_custo);
  return linhas.flatMap((linha) => linha.quantidade === null ? [] : [{
    descricao: linha.descricao, unidade: linha.unidade, quantidade: linha.quantidade,
    custo_unitario: linha.custo === null ? null : linha.preco_unitario,
    planejamento: {
      servico_codigo: servico.codigo, item_codigo: linha.codigo, fonte: linha.fonte, vigencia: linha.vigencia, custo: linha.custo,
    },
  }]);
}

export interface Fechamento {
  linhas: LinhaEmitida[];
  cobertura: Cobertura;
  custo_direto: string | null;
  custo_direto_conhecido: string | null;
  preco_final: string | null;
  pendencias: Pendencia[];
}

const PRECISAO_PYTHON = 28;

export function estadoDaCobertura(precificados: number, pendentes: number): EstadoCobertura {
  if (precificados === 0) return "sem_preco";
  return pendentes ? "parcial" : "completo";
}

const fonteDe = (linha: LinhaDoRascunho): FonteDaLinha | null => {
  if (linha.custo_unitario === null) return null;
  if (linha.planejamento) return linha.planejamento.fonte;
  if (linha.estatistica_custo === null) return null;
  return linha.estatistica_custo === "manual" ? "manual" : "historico";
};

/**
 * Vigência da fonte que deu o preço da linha calculada: a gravada na origem da linha ou, quando ela não a registrou, a do
 * mesmo item e fonte no cálculo vinculado. Linha sem preço ou fora do cálculo não tem vigência.
 */
function vigenciaDe(linha: LinhaDoRascunho, servicos: readonly ServicoEmitido[]): string | null {
  const origem = linha.planejamento;
  if (!origem || linha.custo_unitario === null || origem.fonte === null) return null;
  if (origem.vigencia) return origem.vigencia;
  const servico = servicos.find((s) => s.codigo === origem.servico_codigo) as Partial<ServicoComPrecoGravado> | undefined;
  const itens = [servico?.preco_composicao ?? null, ...(Array.isArray(servico?.insumos) ? servico.insumos : [])];
  return itens.find((item) => item?.codigo === origem.item_codigo && item.fonte === origem.fonte && item.vigencia)?.vigencia ?? null;
}

function custoDaLinha(quantidade: string, preco: string) {
  const produto = arredondarSignificativos(multiplicar(lerDecimalExato(quantidade), lerDecimalExato(preco)), PRECISAO_PYTHON);
  return comLimite(quantizar(produto, 2));
}

/** `custo_direto × (1 + bdi / 100)`, aplicado uma vez sobre o custo direto em duas casas. */
export function precoComBdi(custoDireto: string, bdiPct: string) {
  const fator = somar({ coeficiente: 1n, expoente: 0 }, multiplicar(lerDecimalExato(bdiPct), { coeficiente: 1n, expoente: -2 }));
  const produto = arredondarSignificativos(multiplicar(lerDecimalExato(custoDireto), fator), PRECISAO_PYTHON);
  return comLimite(quantizar(produto, 2));
}

/**
 * Fecha a revisão: cobertura pela regra do B3 (zero confirmado conta como precificado), subtotal conhecido com a mesma
 * aritmética de `totalDoRascunho`, custo direto só com cobertura completa e BDI aplicado uma vez. Lança `TotalForaDoLimite`.
 */
export function fecharRevisao(
  rascunho: readonly LinhaDoRascunho[], bdiPct: string | null, servicos: readonly ServicoEmitido[] = [],
): Fechamento {
  const pendencias: Pendencia[] = [];
  let precificados = 0;
  const servicosComLinhas = new Set(rascunho.flatMap((linha) => linha.planejamento ? [linha.planejamento.servico_codigo] : []));
  const semLinhas = servicos.filter((servico) => !servicosComLinhas.has(servico.codigo)).length;
  const linhas = rascunho.map((linha, indice): LinhaEmitida => {
    const ordem = indice + 1;
    if (linha.custo_unitario === null) {
      pendencias.push({ tipo: "preco_ausente", mensagem: `Sem preço unitário: ${linha.descricao}`, linha: ordem });
    } else {
      precificados++;
    }
    const vigencia = vigenciaDe(linha, servicos);
    const origemCalculada = linha.planejamento && {
      servico_codigo: linha.planejamento.servico_codigo, item_codigo: linha.planejamento.item_codigo,
      fonte: linha.planejamento.fonte, vigencia,
    };
    return {
      ordem, descricao: linha.descricao, unidade: linha.unidade, quantidade: linha.quantidade,
      preco_unitario: linha.custo_unitario,
      custo: linha.planejamento ? linha.planejamento.custo
        : linha.custo_unitario === null ? null : custoDaLinha(linha.quantidade, linha.custo_unitario),
      fonte: fonteDe(linha), vigencia,
      origem: {
        item_id: linha.item_id, estatistica: linha.estatistica, estatistica_custo: linha.estatistica_custo, n_obras: linha.n_obras,
        ajustado: linha.ajustado, justificativa_ajuste: linha.justificativa_ajuste, itens_planilha: linha.origens,
        ...(origemCalculada && { planejamento: origemCalculada }),
      },
    };
  });
  const cobertura: Cobertura = {
    estado: estadoDaCobertura(precificados, linhas.length - precificados + semLinhas),
    itens_precificados: precificados,
    itens_pendentes: linhas.length - precificados + semLinhas,
  };
  const conhecido = totalDoRascunho(rascunho.map((linha) => ({ ...linha, custo_calculado: linha.planejamento?.custo })), true);
  const custoDireto = cobertura.estado === "completo" ? conhecido : null;
  if (bdiPct === null) pendencias.push({ tipo: "bdi_ausente", mensagem: "BDI não informado: o preço final fica em aberto" });
  for (const servico of servicos) {
    for (const { tipo, mensagem } of servico.pendencias) pendencias.push({ tipo, mensagem, servico: servico.codigo });
  }
  return {
    linhas, cobertura, custo_direto: custoDireto, custo_direto_conhecido: conhecido,
    preco_final: custoDireto !== null && bdiPct !== null ? precoComBdi(custoDireto, bdiPct) : null, pendencias,
  };
}

export interface RevisaoGravada {
  id: string;
  numero: number;
  orcamento_id: string;
  orcamento_codigo: string;
  titulo: string;
  estado: EstadoRevisao;
  criada_em: string;
  responsavel: { id: string; nome: string | null };
  data_base: string | null;
  escopo: string | null;
  exclusoes: string | null;
  premissas: string | null;
  rascunho_versao: string;
  linhas: LinhaEmitida[];
  servicos: ServicoEmitido[];
  cobertura: Cobertura;
  custo_direto: string | null;
  custo_direto_conhecido: string | null;
  bdi_pct: string | null;
  preco_final: string | null;
  pendencias: Pendencia[];
}

export type RevisaoOrcamento = RevisaoGravada & { pode_ver_precos: boolean };

/** Sem `preco:ver`, preços, custos e totais saem `null` e as quantidades ficam; sem `projeto:ver`, sem os itens de planilha. */
export function paraLeitor(revisao: RevisaoGravada, podeVerPrecos: boolean, podeVerProjetos: boolean): RevisaoOrcamento {
  return {
    ...revisao,
    linhas: revisao.linhas.map((linha) => ({
      ...linha,
      ...(!podeVerPrecos && { preco_unitario: null, custo: null }),
      origem: { ...linha.origem, itens_planilha: podeVerProjetos ? linha.origem.itens_planilha : [] },
    })),
    ...(!podeVerPrecos && {
      servicos: mascararPrecosDeServico(revisao.servicos), custo_direto: null, custo_direto_conhecido: null, preco_final: null,
    }),
    pode_ver_precos: podeVerPrecos,
  };
}
