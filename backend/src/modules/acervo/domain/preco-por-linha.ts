import { unidadeComparavel } from "./importacao-precos";
import { normalizarTexto } from "./preco";

export const FONTES_PRECO = ["tabela_propria", "fornecedor"] as const;
export type FontePreco = (typeof FONTES_PRECO)[number];
/** Ordem usada quando a política não define outra: tabela própria e depois fornecedor. */
export const FONTES_PADRAO: readonly FontePreco[] = ["tabela_propria", "fornecedor"];
export const MAXIMO_LINHAS = 1000;

const NOME_FONTE: Record<FontePreco, string> = { tabela_propria: "tabela própria", fornecedor: "fornecedor" };

/** Insumo ou serviço a precificar. Casa pelo código do catálogo da empresa e, sem código conhecido, pela descrição exata. */
export interface LinhaParaPrecificar {
  codigo?: string | null;
  descricao?: string | null;
  unidade: string | null;
}

export interface PoliticaDePreco {
  /** Fontes habilitadas, da preferida à última. Ausente: `FONTES_PADRAO`. */
  fontes?: readonly FontePreco[];
  /** Ids dos fornecedores habilitados, do preferido ao último. Ausente: todos os ativos, com a mesma prioridade. */
  fornecedores?: readonly string[];
}

export interface PedidoDePrecos extends PoliticaDePreco {
  /** Data-base do orçamento (AAAA-MM-DD). Só vale preço com vigência até ela. */
  data_base: string;
  linhas: readonly LinhaParaPrecificar[];
}

/** Preço cadastrado e revisado da empresa que pode casar com uma linha. */
export interface CandidatoDePreco {
  fonte: FontePreco;
  /** Registro do preço: `custo_insumo_referencia.id` ou `insumo_fornecedor.id`. */
  preco_id: string;
  /** Código do insumo no catálogo da empresa. */
  codigo: string | null;
  descricao_normalizada: string;
  unidade: string | null;
  preco_unitario: string;
  vigente_desde: string | null;
  /** Lote de importação da tabela própria. */
  tabela_id: string | null;
  fornecedor_id: string | null;
  fornecedor: string | null;
}

export type SituacaoPreco = "precificado" | "pendente" | "revisao";
export type MotivoPreco =
  | "codigo_unidade" | "descricao_unidade"
  | "unidade_divergente" | "so_vigencia_futura" | "sem_vigencia" | "sem_preco" | "linha_sem_identificacao" | "linha_sem_unidade"
  | "empate";

export interface OpcaoDePreco {
  fonte: FontePreco;
  preco_id: string;
  tabela_id: string | null;
  fornecedor_id: string | null;
  fornecedor: string | null;
  unidade: string | null;
  /** Escala do campo no banco. `null` sem `preco:ver`. */
  preco_unitario: string | null;
  vigente_desde: string | null;
}

export interface PrecoDaLinha {
  situacao: SituacaoPreco;
  motivo: MotivoPreco;
  detalhe: string;
  /** Escala do campo no banco; `null` sem preço escolhido ou sem `preco:ver` (nunca zero no lugar da ausência). */
  preco_unitario: string | null;
  moeda: "BRL" | null;
  unidade: string | null;
  fonte: FontePreco | null;
  preco_id: string | null;
  tabela_id: string | null;
  fornecedor_id: string | null;
  fornecedor: string | null;
  vigente_desde: string | null;
  /** Candidatos empatados que o revisor escolhe (só na situação `revisao`). */
  empatados: OpcaoDePreco[];
  /** Fontes anteriores na ordem que não deram o preço, e por quê. */
  avisos: string[];
}

export interface PrecosDasLinhas {
  data_base: string;
  fontes: FontePreco[];
  pode_ver_precos: boolean;
  /** Na mesma ordem das linhas do pedido. */
  linhas: PrecoDaLinha[];
}

type NaFonte =
  | { tipo: "escolhido"; candidato: CandidatoDePreco; motivo: "codigo_unidade" | "descricao_unidade" }
  | { tipo: "empate"; candidatos: CandidatoDePreco[]; detalhe: string }
  | { tipo: "pendencia"; motivo: Exclude<MotivoPreco, "codigo_unidade" | "descricao_unidade" | "empate">; detalhe: string };

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataValida(texto: string) {
  const partes = DATA.exec(texto);
  if (!partes) return false;
  const data = new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3])));
  return data.toISOString().slice(0, 10) === texto;
}

/** Fontes na ordem da política, sem repetição. Fonte desconhecida é erro do chamador. */
export function fontesDaPolitica(politica: PoliticaDePreco): FontePreco[] {
  const fontes = [...(politica.fontes ?? FONTES_PADRAO)];
  for (const fonte of fontes) {
    if (!(FONTES_PRECO as readonly string[]).includes(fonte)) throw new RangeError(`fonte de preço desconhecida: ${fonte}`);
  }
  if (new Set(fontes).size !== fontes.length) throw new RangeError("fonte de preço repetida na política");
  return fontes;
}

const texto = (valor: string | null | undefined) => valor?.trim() ? valor.trim() : null;

export const codigoDaLinha = (linha: LinhaParaPrecificar) => texto(linha.codigo);
export const descricaoDaLinha = (linha: LinhaParaPrecificar) => {
  const descricao = texto(linha.descricao);
  return descricao === null ? null : normalizarTexto(descricao) || null;
};

const opcao = (c: CandidatoDePreco): OpcaoDePreco => ({
  fonte: c.fonte, preco_id: c.preco_id, tabela_id: c.tabela_id, fornecedor_id: c.fornecedor_id, fornecedor: c.fornecedor,
  unidade: c.unidade, preco_unitario: c.preco_unitario, vigente_desde: c.vigente_desde,
});

const maisRecentes = (candidatos: CandidatoDePreco[]) => {
  const data = candidatos.reduce((maior, c) => (c.vigente_desde! > maior ? c.vigente_desde! : maior), "");
  return candidatos.filter((c) => c.vigente_desde === data);
};

function escolherNaFonte(
  fonte: FontePreco, linha: LinhaParaPrecificar, candidatos: CandidatoDePreco[], politica: PoliticaDePreco, dataBase: string,
): NaFonte {
  const codigo = codigoDaLinha(linha);
  const descricao = descricaoDaLinha(linha);
  const daFonte = candidatos.filter((c) => c.fonte === fonte
    && (fonte !== "fornecedor" || !politica.fornecedores || politica.fornecedores.includes(c.fornecedor_id!)));
  // O código identifica o item: se ele casa na fonte, a descrição não é usada nessa fonte.
  const doCodigo = codigo === null ? [] : daFonte.filter((c) => c.codigo === codigo);
  const casados = doCodigo.length ? doCodigo : descricao === null ? [] : daFonte.filter((c) => c.descricao_normalizada === descricao);
  if (!casados.length) return { tipo: "pendencia", motivo: "sem_preco", detalhe: `${NOME_FONTE[fonte]}: nenhum preço para o item.` };

  const unidade = unidadeComparavel(linha.unidade!);
  const naUnidade = casados.filter((c) => c.unidade !== null && unidadeComparavel(c.unidade) === unidade);
  if (!naUnidade.length) {
    const outras = [...new Set(casados.map((c) => c.unidade ?? "sem unidade"))].join(", ");
    return {
      tipo: "pendencia", motivo: "unidade_divergente",
      detalhe: `${NOME_FONTE[fonte]}: o item tem preço só em outra unidade (${outras}), e o preço não é convertido.`,
    };
  }
  const datados = naUnidade.filter((c) => c.vigente_desde !== null);
  if (!datados.length) {
    return { tipo: "pendencia", motivo: "sem_vigencia", detalhe: `${NOME_FONTE[fonte]}: o preço do item não tem vigência informada.` };
  }
  const elegiveis = datados.filter((c) => c.vigente_desde! <= dataBase);
  if (!elegiveis.length) {
    const proxima = datados.reduce((menor, c) => (c.vigente_desde! < menor ? c.vigente_desde! : menor), datados[0].vigente_desde!);
    return {
      tipo: "pendencia", motivo: "so_vigencia_futura",
      detalhe: `${NOME_FONTE[fonte]}: só há preço com vigência posterior à data-base (a partir de ${proxima}).`,
    };
  }

  let empatados: CandidatoDePreco[];
  if (fonte === "fornecedor") {
    const prioridade = (c: CandidatoDePreco) => politica.fornecedores ? politica.fornecedores.indexOf(c.fornecedor_id!) : 0;
    const melhor = Math.min(...elegiveis.map(prioridade));
    const porFornecedor = new Map<string, CandidatoDePreco[]>();
    for (const c of elegiveis.filter((c) => prioridade(c) === melhor)) {
      porFornecedor.set(c.fornecedor_id!, [...(porFornecedor.get(c.fornecedor_id!) ?? []), c]);
    }
    empatados = [...porFornecedor.values()].flatMap(maisRecentes);
  } else {
    empatados = maisRecentes(elegiveis);
  }
  if (empatados.length > 1) {
    return {
      tipo: "empate", candidatos: empatados,
      detalhe: `${NOME_FONTE[fonte]}: ${empatados.length} preços empatados na mesma prioridade; escolha um na revisão.`,
    };
  }
  return { tipo: "escolhido", candidato: empatados[0], motivo: doCodigo.length ? "codigo_unidade" : "descricao_unidade" };
}

const vazio = { preco_unitario: null, moeda: null, unidade: null, fonte: null, preco_id: null, tabela_id: null,
  fornecedor_id: null, fornecedor: null, vigente_desde: null } as const;

/**
 * Preço de uma linha na data-base, percorrendo as fontes na ordem da política.
 * A primeira fonte com preço único decide; um empate para na revisão em vez de cair na fonte seguinte.
 * Unidade diferente não casa e o preço nunca é convertido; ausência fica `null` com o motivo, nunca zero.
 */
export function resolverLinha(
  linha: LinhaParaPrecificar, candidatos: CandidatoDePreco[], politica: PoliticaDePreco, dataBase: string,
): PrecoDaLinha {
  const pendente = (motivo: MotivoPreco, detalhe: string, avisos: string[] = []): PrecoDaLinha =>
    ({ situacao: "pendente", motivo, detalhe, ...vazio, empatados: [], avisos });
  if (codigoDaLinha(linha) === null && descricaoDaLinha(linha) === null) {
    return pendente("linha_sem_identificacao", "Informe o código ou a descrição do item.");
  }
  if (!texto(linha.unidade) || !unidadeComparavel(linha.unidade!)) {
    return pendente("linha_sem_unidade", "Informe a unidade do item: sem ela o preço não é escolhido.");
  }

  const avisos: string[] = [];
  let primeira: Extract<NaFonte, { tipo: "pendencia" }> | null = null;
  for (const fonte of fontesDaPolitica(politica)) {
    const resultado = escolherNaFonte(fonte, linha, candidatos, politica, dataBase);
    if (resultado.tipo === "escolhido") {
      const { candidato } = resultado;
      return {
        situacao: "precificado", motivo: resultado.motivo,
        detalhe: `${NOME_FONTE[fonte]}: vigência de ${candidato.vigente_desde}, a última até a data-base ${dataBase}.`,
        ...opcao(candidato), moeda: "BRL", empatados: [], avisos,
      };
    }
    if (resultado.tipo === "empate") {
      return {
        situacao: "revisao", motivo: "empate", detalhe: resultado.detalhe, ...vazio,
        empatados: resultado.candidatos.map(opcao), avisos,
      };
    }
    if (primeira === null || (primeira.motivo === "sem_preco" && resultado.motivo !== "sem_preco")) primeira = resultado;
    avisos.push(resultado.detalhe);
  }
  return primeira
    ? pendente(primeira.motivo, primeira.detalhe, avisos)
    : pendente("sem_preco", "Nenhuma fonte de preço habilitada.");
}

/** Omite os valores monetários para quem não tem `preco:ver`, mantendo fonte, vigência e motivo. */
export function semValores(linha: PrecoDaLinha): PrecoDaLinha {
  return {
    ...linha, preco_unitario: null,
    empatados: linha.empatados.map((c) => ({ ...c, preco_unitario: null })),
  };
}
