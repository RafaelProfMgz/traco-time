import { chamarApi, consultarAcervo } from "@/lib/api";
import { coberturaDasLinhas, type Cobertura } from "@/lib/cobertura";
import type { CampoDoPedido, NaturezaDoValor, PedidoRevisavel } from "@/lib/tipos";

export type Medicao = "area_x_espessura" | "verba";
export type FontePreco = "tabela_propria" | "fornecedor" | "sinapi";
export type RegimeSinapi = "desonerado" | "nao_desonerado";

export type AjusteManual = { quantidade: string; justificativa: string };

export type ServicoACalcular = {
  codigo: string;
  medicao?: Medicao | null;
  ajuste_manual?: AjusteManual | null;
  chave_medicao_anterior?: string | null;
};

export type PedidoDeCalculo = {
  revisao: PedidoRevisavel;
  data_base: string;
  servicos: ServicoACalcular[];
  fontes?: FontePreco[];
  sinapi?: { uf: string; regime: RegimeSinapi; mes?: string };
};

type PrecoCalculado = {
  preco_unitario?: string | null;
  fonte?: FontePreco | null;
  vigencia?: string | null;
  motivo?: string | null;
  custo?: string | null;
};

export type InsumoCalculado = PrecoCalculado & {
  tipo: "material" | "mao_de_obra" | "equipamento" | "servico";
  codigo: string;
  descricao: string;
  unidade: string;
  quantidade: string;
  origens: {
    composicao: string;
    composicao_versao: number;
    coeficiente: string;
    perda_pct: string | null;
    perda_aplicada: boolean;
    quantidade: string;
  }[];
  entra_no_custo?: boolean;
};

export type PendenciaDoServico = {
  tipo: string;
  servico: string;
  composicao: string | null;
  item: string | null;
  campo: CampoDoPedido | null;
  mensagem: string;
};

export type ServicoCalculado = {
  codigo: string;
  medicao: Medicao | null;
  quantidade_calculada: string | null;
  quantidade_adotada: string | null;
  unidade: string | null;
  formula: string | null;
  conta: string | null;
  parametros: { campo: CampoDoPedido; valor: string; unidade: string | null; natureza: NaturezaDoValor }[];
  ajuste_manual: AjusteManual | null;
  origem: {
    composicao_id: string;
    codigo: string;
    descricao: string;
    versao: number;
    origem: "empresa" | "comum";
    unidade: string;
    vigente_desde: string;
    usa_custo: "fechado" | "filhos";
  } | null;
  custo_pela: "composicao" | "insumos" | null;
  preco_composicao?: (PrecoCalculado & { codigo: string; unidade: string }) | null;
  insumos: InsumoCalculado[];
  horas_por_especialidade: { especialidade: string | null; horas: string }[];
  chave_medicao: string | null;
  recalculo: "inalterado" | "medida_alterada" | null;
  pendencias: PendenciaDoServico[];
  custo_direto_conhecido?: string | null;
  itens_precificados?: number;
  itens_pendentes?: number;
};

export type CalculoDeServicos = {
  geracao_id: string;
  revisao_id: string;
  data_base: string;
  servicos: ServicoCalculado[];
  afetados: string[];
};

export type ComposicaoDaEmpresa = { id: string; codigo: string; descricao: string; unidade: string; versao: number };

export const ROTULOS_DA_MEDICAO: Record<Medicao, string> = {
  area_x_espessura: "Área × espessura",
  verba: "Verba fixa",
};

export const ROTULOS_DA_FONTE: Record<FontePreco, string> = {
  tabela_propria: "Tabela própria",
  fornecedor: "Fornecedor",
  sinapi: "SINAPI",
};

export const ROTULOS_DO_TIPO: Record<InsumoCalculado["tipo"], string> = {
  material: "Material",
  mao_de_obra: "Mão de obra",
  equipamento: "Equipamento",
  servico: "Serviço auxiliar",
};

const MOTIVOS: Record<string, string> = {
  codigo_unidade: "mesmo código e unidade",
  descricao_unidade: "mesma descrição e unidade",
  codigo_sinapi_unidade: "código SINAPI e unidade",
  unidade_divergente: "só há preço em outra unidade",
  so_vigencia_futura: "só há preço com vigência futura",
  sem_vigencia: "o preço não tem vigência",
  sem_preco: "nenhuma fonte tem preço",
  linha_sem_identificacao: "insumo sem código nem descrição",
  linha_sem_unidade: "insumo sem unidade",
  sem_codigo_sinapi: "sem código SINAPI",
  sem_referencia_sinapi: "sem referência SINAPI para a UF e o regime",
  ciclo_composicao: "composição em ciclo",
  empate: "preços empatados, escolha na revisão",
  tipo_sinapi_ambiguo: "código SINAPI ambíguo, escolha na revisão",
};

export const rotuloDoMotivo = (motivo: string | null | undefined) => (motivo ? (MOTIVOS[motivo] ?? motivo) : null);

export const MAXIMO_SERVICOS = 50;
export const MINIMO_JUSTIFICATIVA = 3;
export const MAXIMO_JUSTIFICATIVA = 500;

/** Data local `AAAA-MM-DD`, sem passar por UTC (às 22h em Cuiabá ainda é o mesmo dia). */
export function dataDeHoje(agora = new Date()) {
  return [agora.getFullYear(), agora.getMonth() + 1, agora.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/**
 * Quantidade adotada à mão no formato do contrato (`^\d{1,12}(\.\d{1,6})?$`) com a justificativa aparada.
 * Devolve a mensagem do primeiro problema em vez do ajuste.
 */
export function validarAjuste(quantidade: string, justificativa: string): { ajuste: AjusteManual } | { erro: string } {
  const limpo = quantidade.trim().replace(/\s/g, "");
  const normalizado = limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo;
  if (!/^\d+(\.\d+)?$/.test(normalizado)) return { erro: "Informe a quantidade adotada (ex.: 12,5)." };
  const [inteira, fracao = ""] = normalizado.split(".");
  const semZeros = inteira.replace(/^0+(?=\d)/, "");
  if (semZeros.length > 12) return { erro: "A quantidade pode ter até 12 dígitos antes da vírgula." };
  if (fracao.length > 6) return { erro: "A quantidade pode ter até 6 casas decimais." };
  const texto = justificativa.trim();
  if (texto.length < MINIMO_JUSTIFICATIVA) return { erro: "Explique por que a quantidade adotada é diferente da calculada." };
  if (texto.length > MAXIMO_JUSTIFICATIVA) return { erro: `A justificativa pode ter até ${MAXIMO_JUSTIFICATIVA} caracteres.` };
  return { ajuste: { quantidade: fracao ? `${semZeros}.${fracao}` : semZeros, justificativa: texto } };
}

export function coberturaDoServico(servico: ServicoCalculado): Cobertura {
  return coberturaDasLinhas(linhasDoServico(servico), servico.custo_direto_conhecido);
}

/** Linha que compõe o custo do serviço. Uma quantidade pendente fica sem valor. */
export type LinhaCalculada = {
  chave: string;
  servico: string;
  descricao: string;
  unidade: string;
  quantidade: string | null;
  custoUnitario: string | null;
  custoCalculado?: string | null;
};

function linhasDoServico(servico: ServicoCalculado): LinhaCalculada[] {
  if (servico.custo_pela === "composicao") {
    const preco = servico.preco_composicao;
    return [{
      chave: `${servico.codigo}|composicao`,
      servico: servico.codigo,
      descricao: servico.origem?.descricao ?? servico.codigo,
      unidade: preco?.unidade ?? servico.unidade ?? "",
      quantidade: servico.quantidade_adotada,
      custoUnitario: preco?.preco_unitario ?? null,
      custoCalculado: preco?.custo,
    }];
  }
  const linhas = servico.insumos.filter((insumo) => insumo.entra_no_custo !== false).map((insumo) => ({
    chave: `${servico.codigo}|${insumo.tipo}|${insumo.codigo}|${insumo.unidade}`,
    servico: servico.codigo,
    descricao: insumo.descricao,
    unidade: insumo.unidade,
    quantidade: insumo.quantidade,
    custoUnitario: insumo.preco_unitario ?? null,
    custoCalculado: insumo.custo,
  }));
  if (linhas.length || servico.pendencias.length === 0) return linhas;
  return [{
    chave: `${servico.codigo}|pendente`,
    servico: servico.codigo,
    descricao: servico.origem?.descricao ?? servico.codigo,
    unidade: servico.unidade ?? "",
    quantidade: null,
    custoUnitario: null,
  }];
}

export function linhasDoCalculo(calculo: CalculoDeServicos): LinhaCalculada[] {
  return calculo.servicos.flatMap(linhasDoServico);
}

/**
 * Leva o cálculo ao rascunho: o mesmo `geracao_id` não entra de novo, e um cálculo novo substitui o anterior
 * em vez de somar linhas, porque cada geração já traz todos os serviços pedidos.
 */
export function levarAoRascunho(
  atual: CalculoDeServicos | null | undefined,
  novo: CalculoDeServicos,
): { calculo: CalculoDeServicos; situacao: "ja_no_rascunho" | "substituido" | "incluido" } {
  if (atual?.geracao_id === novo.geracao_id) return { calculo: atual, situacao: "ja_no_rascunho" };
  return { calculo: novo, situacao: atual ? "substituido" : "incluido" };
}

/** Pedido de cálculo a partir do anterior: leva a `chave_medicao` de cada serviço para o servidor apontar o que mudou. */
export function servicosParaRecalcular(
  pedidos: readonly ServicoACalcular[],
  anterior: CalculoDeServicos | null | undefined,
): ServicoACalcular[] {
  const chaves = new Map((anterior?.servicos ?? []).map((s) => [s.codigo, s.chave_medicao]));
  return pedidos.map((p) => ({ ...p, chave_medicao_anterior: chaves.get(p.codigo) ?? null }));
}

export function calcularServicos(empresa: string, pedido: PedidoDeCalculo) {
  return chamarApi<CalculoDeServicos>(empresa, "/planejamento/servicos/calcular", "POST", pedido);
}

/** Composições da empresa para sugerir o código; as da base comum são digitadas pelo código. */
export async function listarComposicoes(empresa: string, signal?: AbortSignal): Promise<ComposicaoDaEmpresa[]> {
  const versoes = await consultarAcervo<ComposicaoDaEmpresa[]>(empresa, "/composicoes?limite=500", signal);
  const porCodigo = new Map<string, ComposicaoDaEmpresa>();
  for (const v of versoes) if ((porCodigo.get(v.codigo)?.versao ?? 0) < v.versao) porCodigo.set(v.codigo, v);
  return [...porCodigo.values()].sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR"));
}
