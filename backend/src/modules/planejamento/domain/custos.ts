import { fixo, lerRacional, multiplicar, somar, ZERO, type Racional } from "./decimal";
import {
  unidadeCanonica, type CalculoDeServicos, type FonteDePreco, type InsumoCalculado, type PendenciaDoServico, type ServicoCalculado,
} from "./servicos";

export const DETALHE_PRECOS_INDISPONIVEIS = "Preços indisponíveis";

/** O resolvedor de preços falhou: vira 503, nunca linha sem preço. */
export class PrecosIndisponiveis extends Error {
  constructor() {
    super(DETALHE_PRECOS_INDISPONIVEIS);
  }
}

export const MENSAGEM_PRECOS_SEM_PERMISSAO = "sem permissão para precificar: exige orcamento:criar";

/** O acervo recusou os preços porque o ator não tem `orcamento:criar`: as linhas ficam sem preço, com pendência. */
export class PrecosSemPermissao extends Error {
  constructor() {
    super(MENSAGEM_PRECOS_SEM_PERMISSAO);
  }
}

/** Insumo, serviço auxiliar ou composição fechada a precificar, pelo código e pela unidade. */
export interface LinhaDePreco {
  codigo: string;
  descricao: string;
  unidade: string;
}

export const SITUACOES_DE_PRECO = ["precificado", "pendente", "revisao", "sem_permissao"] as const;
export type SituacaoDoPreco = (typeof SITUACOES_DE_PRECO)[number];

/** O que o resolvedor do acervo devolveu para uma linha. `preco_unitario` é nulo sem preço ou sem `preco:ver`. */
export interface PrecoResolvido {
  situacao: Exclude<SituacaoDoPreco, "sem_permissao">;
  motivo: string;
  detalhe: string;
  preco_unitario: string | null;
  fonte: FonteDePreco | null;
  vigente_desde: string | null;
}

export interface PrecosResolvidos {
  fontes: FonteDePreco[];
  pode_ver_precos: boolean;
  /** Na ordem das linhas pedidas. */
  linhas: PrecoResolvido[];
}

export interface PrecoDaLinhaCalculada {
  situacao_preco: SituacaoDoPreco;
  /** Decimal com a escala do acervo. Nulo sem preço ou sem `preco:ver`, nunca zero no lugar da ausência. */
  preco_unitario: string | null;
  /** Quantidade × preço unitário, com 2 casas. Nulo quando o preço é nulo. */
  custo: string | null;
  fonte: FonteDePreco | null;
  vigencia: string | null;
  motivo: string | null;
  detalhe_preco: string;
}

export interface InsumoComPreco extends InsumoCalculado, PrecoDaLinhaCalculada {
  /** Falso quando o serviço é custeado pela composição fechada: a linha fica só para conferência. */
  entra_no_custo: boolean;
}

export interface PrecoDaComposicao extends PrecoDaLinhaCalculada {
  codigo: string;
  unidade: string;
}

export interface ServicoComCusto extends Omit<ServicoCalculado, "insumos"> {
  insumos: InsumoComPreco[];
  /** O preço da própria composição quando `custo_pela` é `composicao`; nulo nos outros casos. */
  preco_composicao: PrecoDaComposicao | null;
  /** Soma dos custos conhecidos das linhas que entram no custo, 2 casas. Nulo sem nenhum custo conhecido ou sem `preco:ver`. */
  custo_direto_conhecido: string | null;
  itens_precificados: number;
  itens_pendentes: number;
}

export interface CalculoComCustos extends Omit<CalculoDeServicos, "servicos"> {
  servicos: ServicoComCusto[];
  /** Fontes de preço consultadas, na ordem da política. */
  fontes_preco: FonteDePreco[];
  pode_ver_precos: boolean;
}

const chave = (codigo: string, unidade: string) => `${codigo}\u0000${unidadeCanonica(unidade)}`;

/** Linha da composição fechada do serviço, quando o custo vem dela. */
function linhaDaComposicao(servico: ServicoCalculado): LinhaDePreco | null {
  if (servico.custo_pela !== "composicao" || !servico.origem) return null;
  return { codigo: servico.origem.codigo, descricao: servico.origem.descricao, unidade: servico.origem.unidade };
}

/** Cada código e unidade uma vez: os insumos de todos os serviços e as composições fechadas que dão o custo do serviço. */
export function linhasParaPrecificar(calculo: CalculoDeServicos): LinhaDePreco[] {
  const linhas = new Map<string, LinhaDePreco>();
  for (const servico of calculo.servicos) {
    const daComposicao = linhaDaComposicao(servico);
    for (const linha of [...servico.insumos, ...(daComposicao ? [daComposicao] : [])]) {
      const k = chave(linha.codigo, linha.unidade);
      if (!linhas.has(k)) linhas.set(k, { codigo: linha.codigo, descricao: linha.descricao, unidade: unidadeCanonica(linha.unidade) });
    }
  }
  return [...linhas.values()];
}

const SEM_PERMISSAO: Omit<PrecoDaLinhaCalculada, "custo"> = {
  situacao_preco: "sem_permissao", preco_unitario: null, fonte: null, vigencia: null, motivo: null, detalhe_preco: MENSAGEM_PRECOS_SEM_PERMISSAO,
};

function precoDaLinha(resolvido: PrecoResolvido | null, quantidade: string | null): PrecoDaLinhaCalculada {
  if (!resolvido) return { ...SEM_PERMISSAO, custo: null };
  const preco = resolvido.preco_unitario === null ? null : lerRacional(resolvido.preco_unitario);
  const qtd = quantidade === null ? null : lerRacional(quantidade);
  return {
    situacao_preco: resolvido.situacao,
    preco_unitario: resolvido.preco_unitario,
    custo: resolvido.situacao === "precificado" && preco && qtd ? fixo(multiplicar(qtd, preco), 2).texto : null,
    fonte: resolvido.fonte,
    vigencia: resolvido.vigente_desde,
    motivo: resolvido.motivo,
    detalhe_preco: resolvido.detalhe,
  };
}

function custear(servico: ServicoCalculado, preco: (codigo: string, unidade: string) => PrecoResolvido | null): ServicoComCusto {
  const pelaComposicao = servico.custo_pela === "composicao";
  const insumos = servico.insumos.map((insumo): InsumoComPreco => ({
    ...insumo, ...precoDaLinha(preco(insumo.codigo, insumo.unidade), insumo.quantidade), entra_no_custo: servico.custo_pela === "insumos",
  }));
  const daComposicao = linhaDaComposicao(servico);
  const preco_composicao = daComposicao && {
    codigo: daComposicao.codigo, unidade: daComposicao.unidade,
    ...precoDaLinha(preco(daComposicao.codigo, daComposicao.unidade), servico.quantidade_adotada),
  };
  const noCusto: (PrecoDaLinhaCalculada & { codigo: string })[] = pelaComposicao ? (preco_composicao ? [preco_composicao] : [])
    : insumos.filter(({ entra_no_custo }) => entra_no_custo);
  const pendencias: PendenciaDoServico[] = [...servico.pendencias];
  const local = (codigo: string) => ({ servico: servico.codigo, composicao: servico.origem?.codigo ?? null, item: codigo, campo: null });
  if (noCusto.some(({ situacao_preco }) => situacao_preco === "sem_permissao")) {
    pendencias.push({ tipo: "preco_sem_permissao", ...local(servico.codigo), item: null, mensagem: MENSAGEM_PRECOS_SEM_PERMISSAO });
  }
  for (const linha of noCusto) {
    if (linha.situacao_preco === "pendente" || linha.situacao_preco === "revisao") {
      pendencias.push({ tipo: "preco_pendente", ...local(linha.codigo), mensagem: linha.detalhe_preco });
    }
  }
  const conhecidos = noCusto.flatMap(({ custo }) => (custo === null ? [] : [lerRacional(custo) as Racional]));
  const precificados = noCusto.filter(({ situacao_preco }) => situacao_preco === "precificado").length;
  return {
    ...servico,
    insumos,
    preco_composicao,
    custo_direto_conhecido: conhecidos.length ? fixo(conhecidos.reduce(somar, ZERO), 2).texto : null,
    itens_precificados: precificados,
    itens_pendentes: noCusto.length - precificados,
    pendencias,
  };
}

/**
 * Preço e custo de cada linha e o custo direto conhecido de cada serviço. `custo_pela: "insumos"` soma os insumos;
 * `"composicao"` usa só o preço da composição fechada e os insumos ficam para conferência, sem somar, para o custo não
 * contar duas vezes. Linha sem preço vira pendência; o subtotal é só o do que tem preço. `precos` nulo: o ator não pode
 * precificar, e toda linha fica `sem_permissao`.
 */
export function custearServicos(
  calculo: CalculoDeServicos, linhas: LinhaDePreco[], precos: PrecosResolvidos | null, fontesPedidas: readonly FonteDePreco[],
): CalculoComCustos {
  const porChave = new Map(linhas.map((linha, i) => [chave(linha.codigo, linha.unidade), precos?.linhas[i] ?? null]));
  const preco = (codigo: string, unidade: string) => porChave.get(chave(codigo, unidade)) ?? null;
  return {
    ...calculo,
    servicos: calculo.servicos.map((servico) => custear(servico, preco)),
    fontes_preco: precos?.fontes ?? [...fontesPedidas],
    pode_ver_precos: precos?.pode_ver_precos ?? false,
  };
}
