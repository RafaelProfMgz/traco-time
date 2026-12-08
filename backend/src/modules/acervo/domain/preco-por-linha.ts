import type { ItemComposicao, Regime, TipoSinapi, Uf } from "../../sinapi/sinapi.module";
import { unidadeComparavel } from "./importacao-precos";
import { normalizarTexto } from "./preco";

/** `cotacao_externa` ainda não tem provedor ativo: na ordem, cede à fonte seguinte com aviso. */
export const FONTES_PRECO = ["tabela_propria", "fornecedor", "cotacao_externa", "sinapi"] as const;
export type FontePreco = (typeof FONTES_PRECO)[number];
/** Ordem usada quando a política não define outra: tabela própria e depois fornecedor. SINAPI só entra quando listado. */
export const FONTES_PADRAO: readonly FontePreco[] = ["tabela_propria", "fornecedor"];
export const MAXIMO_LINHAS = 1000;

const NOME_FONTE: Record<FontePreco, string> = {
  tabela_propria: "tabela própria", fornecedor: "fornecedor", cotacao_externa: "cotação externa", sinapi: "SINAPI",
};

/**
 * Insumo ou serviço a precificar. Na tabela própria e no fornecedor casa pelo código do catálogo da empresa e, sem código
 * conhecido, pela descrição exata; no SINAPI casa só pelo código SINAPI.
 */
export interface LinhaParaPrecificar {
  codigo?: string | null;
  descricao?: string | null;
  unidade: string | null;
  /** Código SINAPI do insumo ou da composição (zeros à esquerda não contam). */
  codigo_sinapi?: string | null;
  /** Sem ele o código vale para insumo ou composição; se os dois existirem na unidade da linha, ela vai para revisão. */
  tipo_sinapi?: TipoSinapi | null;
}

/** Referência SINAPI do pedido. Obrigatória quando a política habilita a fonte `sinapi`. */
export interface ParametrosSinapi {
  uf: string;
  regime: string;
  /** Competência `AAAA-MM`; ausente vale o mês da data-base. Posterior ao mês da data-base é recusada. */
  mes?: string;
  /** Devolve a árvore analítica das composições escolhidas, só informativa: o preço da linha é o custo da composição fechada. */
  analitico?: boolean;
}

/** Item da árvore analítica: insumo (`itens` null) ou composição filha com os seus próprios itens. */
export interface ItemAnalitico extends ItemComposicao {
  /** Itens da composição filha; null em insumo ou quando a filha não está na referência. */
  itens: ItemAnalitico[] | null;
}

/** Item SINAPI com o código pedido na referência escolhida (preço do insumo ou custo da composição fechada). */
export interface ItemSinapiPreco {
  tipo: TipoSinapi;
  codigo: string;
  descricao: string;
  unidade: string | null;
  preco: string | null;
}

/** O que o resolvedor já leu do SINAPI para o pedido inteiro (uma referência para todas as linhas). */
export interface ConsultaSinapi {
  uf: Uf;
  regime: Regime;
  competencia_pedida: string;
  /** A referência mais recente até a competência pedida, ou null quando não há nenhuma importada. */
  referencia: { mes: string; arquivo: string } | null;
  itens: ItemSinapiPreco[];
  /** Por código de composição, quando o analítico foi pedido; `ciclo` traz o caminho que volta a um código já aberto. */
  analiticos: ReadonlyMap<string, ItemAnalitico[] | null | { ciclo: string[] }> | null;
}

/** Origem do preço SINAPI da linha. */
export interface OrigemSinapi {
  tipo: TipoSinapi;
  codigo: string;
  descricao: string;
  uf: Uf;
  regime: Regime;
  /** Competência usada (`AAAA-MM`). */
  competencia: string;
  competencia_pedida: string;
  /** Meses entre a competência pedida e a usada; 0 quando é a pedida. */
  defasagem_meses: number;
  /** Planilha importada da referência. */
  arquivo: string;
  /** O valor que está em `preco_unitario`. Numa composição é o custo fechado: os itens de `analitico` não se somam a ele. */
  valor_usado: "preco_insumo" | "custo_composicao_fechada";
  /** Árvore analítica da composição, quando pedida; null em insumo ou sem o pedido. */
  analitico: ItemAnalitico[] | null;
}

export interface PoliticaDePreco {
  /** Fontes habilitadas, da preferida à última. Ausente: `FONTES_PADRAO`. */
  fontes?: readonly FontePreco[];
  /** Ids dos fornecedores habilitados, do preferido ao último. Ausente: todos os ativos, com a mesma prioridade. */
  fornecedores?: readonly string[];
  /** Sem `fornecedores`, este fornecedor vem antes dos demais ativos, que seguem com a mesma prioridade. */
  fornecedor_preferido?: string | null;
}

export interface PedidoDePrecos extends PoliticaDePreco {
  /** Data-base do orçamento (AAAA-MM-DD). Só vale preço com vigência até ela. */
  data_base: string;
  linhas: readonly LinhaParaPrecificar[];
  sinapi?: ParametrosSinapi;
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
  | "codigo_unidade" | "descricao_unidade" | "codigo_sinapi_unidade"
  | "unidade_divergente" | "so_vigencia_futura" | "sem_vigencia" | "sem_preco" | "linha_sem_identificacao" | "linha_sem_unidade"
  | "sem_codigo_sinapi" | "sem_referencia_sinapi" | "ciclo_composicao"
  | "fonte_indisponivel" | "empate" | "tipo_sinapi_ambiguo";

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
  /** Origem SINAPI quando a fonte é `sinapi`; null nas outras. */
  sinapi: OrigemSinapi | null;
}

export interface PrecosDasLinhas {
  data_base: string;
  fontes: FontePreco[];
  pode_ver_precos: boolean;
  /** Na mesma ordem das linhas do pedido. */
  linhas: PrecoDaLinha[];
}

type Pendencia = { tipo: "pendencia"; motivo: Exclude<MotivoPreco, MotivoEscolha | "empate" | "tipo_sinapi_ambiguo">; detalhe: string };
type MotivoEscolha = "codigo_unidade" | "descricao_unidade" | "codigo_sinapi_unidade";
type NaFonte =
  | { tipo: "escolhido"; candidato: CandidatoDePreco; motivo: "codigo_unidade" | "descricao_unidade" }
  | { tipo: "sinapi"; preco: string; unidade: string | null; origem: OrigemSinapi; detalhe: string }
  | { tipo: "empate"; candidatos: CandidatoDePreco[]; detalhe: string }
  | { tipo: "ambiguo"; detalhe: string }
  | Pendencia;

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
/** Mesma regra de `normalizarCodigo` do módulo SINAPI: só dígitos, sem zeros à esquerda; inválido é null. */
export const codigoSinapiDaLinha = (linha: LinhaParaPrecificar) => {
  const codigo = texto(linha.codigo_sinapi);
  if (codigo === null || !/^\d{1,20}$/.test(codigo)) return null;
  return codigo.replace(/^0+/, "") || null;
};

const meses = (mes: string) => Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7));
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
    const { fornecedores, fornecedor_preferido: preferido } = politica;
    const prioridade = (c: CandidatoDePreco) =>
      fornecedores ? fornecedores.indexOf(c.fornecedor_id!) : preferido && c.fornecedor_id !== preferido ? 1 : 0;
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

const NOME_REGIME: Record<Regime, string> = { desonerado: "desonerado", nao_desonerado: "não desonerado" };

function escolherNoSinapi(linha: LinhaParaPrecificar, consulta: ConsultaSinapi | null): NaFonte {
  const codigo = codigoSinapiDaLinha(linha);
  if (codigo === null) return { tipo: "pendencia", motivo: "sem_codigo_sinapi", detalhe: "SINAPI: a linha não tem código SINAPI válido." };
  if (consulta === null) {
    return { tipo: "pendencia", motivo: "sem_referencia_sinapi", detalhe: "SINAPI: UF e regime da referência não foram informados." };
  }
  const { uf, regime, competencia_pedida: pedida, referencia } = consulta;
  const onde = `${uf}, regime ${NOME_REGIME[regime]}`;
  if (referencia === null) {
    return {
      tipo: "pendencia", motivo: "sem_referencia_sinapi",
      detalhe: `SINAPI: não há referência importada para ${onde} com competência até ${pedida}.`,
    };
  }
  const nome = `SINAPI ${onde}, competência ${referencia.mes}`;
  const casados = consulta.itens.filter((i) => i.codigo === codigo && (!linha.tipo_sinapi || i.tipo === linha.tipo_sinapi));
  if (!casados.length) return { tipo: "pendencia", motivo: "sem_preco", detalhe: `${nome}: o código ${codigo} não está na referência.` };
  const unidade = unidadeComparavel(linha.unidade!);
  const naUnidade = casados.filter((i) => i.unidade !== null && unidadeComparavel(i.unidade) === unidade);
  if (!naUnidade.length) {
    const outras = [...new Set(casados.map((i) => i.unidade ?? "sem unidade"))].join(", ");
    return {
      tipo: "pendencia", motivo: "unidade_divergente",
      detalhe: `${nome}: o código ${codigo} está em outra unidade (${outras}), e o preço não é convertido.`,
    };
  }
  if (naUnidade.length > 1) {
    return { tipo: "ambiguo", detalhe: `${nome}: o código ${codigo} existe como insumo e como composição; informe tipo_sinapi.` };
  }
  const [item] = naUnidade;
  if (item.preco === null) {
    return { tipo: "pendencia", motivo: "sem_preco", detalhe: `${nome}: o código ${codigo} não tem preço na planilha importada.` };
  }
  const arvore = item.tipo === "composicao" ? consulta.analiticos?.get(codigo) ?? null : null;
  if (arvore !== null && "ciclo" in arvore) {
    return {
      tipo: "pendencia", motivo: "ciclo_composicao",
      detalhe: `${nome}: a composição ${codigo} tem ciclo nos itens (${arvore.ciclo.join(" > ")}).`,
    };
  }
  const defasagem = meses(pedida) - meses(referencia.mes);
  const composicao = item.tipo === "composicao";
  return {
    tipo: "sinapi", preco: item.preco, unidade: item.unidade,
    detalhe: `${nome}${defasagem ? `, ${defasagem} ${defasagem === 1 ? "mês" : "meses"} antes da pedida (${pedida})` : ", a pedida"}`
      + (composicao ? "; o preço é o custo da composição fechada, e os itens analíticos não se somam a ele." : "."),
    origem: {
      tipo: item.tipo, codigo, descricao: item.descricao, uf, regime, competencia: referencia.mes, competencia_pedida: pedida,
      defasagem_meses: defasagem, arquivo: referencia.arquivo,
      valor_usado: composicao ? "custo_composicao_fechada" : "preco_insumo", analitico: arvore,
    },
  };
}

const vazio = { preco_unitario: null, moeda: null, unidade: null, fonte: null, preco_id: null, tabela_id: null,
  fornecedor_id: null, fornecedor: null, vigente_desde: null, sinapi: null } as const;

const fraco = (motivo: MotivoPreco) => motivo === "sem_preco" || motivo === "sem_codigo_sinapi" || motivo === "fonte_indisponivel";

const COTACAO_INDISPONIVEL: Pendencia = {
  tipo: "pendencia", motivo: "fonte_indisponivel",
  detalhe: "cotação externa: nenhum provedor de cotação está ativo; a próxima fonte habilitada foi consultada.",
};

/**
 * Preço de uma linha na data-base, percorrendo as fontes na ordem da política.
 * A primeira fonte com preço único decide; um empate ou ambiguidade para na revisão em vez de cair na fonte seguinte.
 * Unidade diferente não casa e o preço nunca é convertido; ausência fica `null` com o motivo, nunca zero.
 * `sinapi` é a referência já lida para o pedido (null quando a política não habilita a fonte).
 */
export function resolverLinha(
  linha: LinhaParaPrecificar, candidatos: CandidatoDePreco[], politica: PoliticaDePreco, dataBase: string,
  sinapi: ConsultaSinapi | null = null,
): PrecoDaLinha {
  const pendente = (motivo: MotivoPreco, detalhe: string, avisos: string[] = []): PrecoDaLinha =>
    ({ situacao: "pendente", motivo, detalhe, ...vazio, empatados: [], avisos });
  if (codigoDaLinha(linha) === null && descricaoDaLinha(linha) === null && texto(linha.codigo_sinapi) === null) {
    return pendente("linha_sem_identificacao", "Informe o código, o código SINAPI ou a descrição do item.");
  }
  if (!texto(linha.unidade) || !unidadeComparavel(linha.unidade!)) {
    return pendente("linha_sem_unidade", "Informe a unidade do item: sem ela o preço não é escolhido.");
  }

  const avisos: string[] = [];
  let primeira: Pendencia | null = null;
  for (const fonte of fontesDaPolitica(politica)) {
    const resultado = fonte === "sinapi" ? escolherNoSinapi(linha, sinapi)
      : fonte === "cotacao_externa" ? COTACAO_INDISPONIVEL
        : escolherNaFonte(fonte, linha, candidatos, politica, dataBase);
    if (resultado.tipo === "escolhido") {
      const { candidato } = resultado;
      return {
        situacao: "precificado", motivo: resultado.motivo,
        detalhe: `${NOME_FONTE[fonte]}: vigência de ${candidato.vigente_desde}, a última até a data-base ${dataBase}.`,
        ...opcao(candidato), moeda: "BRL", empatados: [], avisos, sinapi: null,
      };
    }
    if (resultado.tipo === "sinapi") {
      return {
        situacao: "precificado", motivo: "codigo_sinapi_unidade", detalhe: resultado.detalhe, ...vazio,
        preco_unitario: resultado.preco, moeda: "BRL", unidade: resultado.unidade, fonte: "sinapi",
        vigente_desde: `${resultado.origem.competencia}-01`, empatados: [], avisos, sinapi: resultado.origem,
      };
    }
    if (resultado.tipo === "empate") {
      return {
        situacao: "revisao", motivo: "empate", detalhe: resultado.detalhe, ...vazio,
        empatados: resultado.candidatos.map(opcao), avisos,
      };
    }
    if (resultado.tipo === "ambiguo") {
      return { situacao: "revisao", motivo: "tipo_sinapi_ambiguo", detalhe: resultado.detalhe, ...vazio, empatados: [], avisos };
    }
    if (primeira === null || (fraco(primeira.motivo) && !fraco(resultado.motivo))) primeira = resultado;
    avisos.push(resultado.detalhe);
  }
  return primeira
    ? pendente(primeira.motivo, primeira.detalhe, avisos)
    : pendente("sem_preco", "Nenhuma fonte de preço habilitada.");
}

const analiticoSemValores = (itens: ItemAnalitico[] | null): ItemAnalitico[] | null =>
  itens && itens.map((item) => ({ ...item, preco_unitario: null, itens: analiticoSemValores(item.itens) }));

/** Omite os valores monetários para quem não tem `preco:ver`, mantendo fonte, vigência e motivo. */
export function semValores(linha: PrecoDaLinha): PrecoDaLinha {
  return {
    ...linha, preco_unitario: null,
    empatados: linha.empatados.map((c) => ({ ...c, preco_unitario: null })),
    sinapi: linha.sinapi && { ...linha.sinapi, analitico: analiticoSemValores(linha.sinapi.analitico) },
  };
}
