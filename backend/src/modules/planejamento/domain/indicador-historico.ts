import { ZERO, comparar, dividir, enxuto, inteiro, lerRacional, multiplicar, somar, type Racional } from "./decimal";
import type { OrigemReferencia } from "./planejamento";

/**
 * Indicador histórico por serviço (E3): quantidade do serviço em cada obra dividida por um denominador pertinente a ele.
 * Sem denominador pertinente, custo fixo ou nenhuma obra com o denominador, não há indicador: volta o motivo, nunca zero
 * nem valor presumido.
 */

export const MAX_OBRAS_INDICADOR = 30;
export const DETALHE_INDICADORES_INDISPONIVEIS = "Indicadores históricos indisponíveis";
export const MOTIVO_RETIRADA = "versão retirada do catálogo: não entra em sugestões novas";
export const MAX_MODELOS_INDICADOR = 30;
const CASAS_QUANTIDADE = 4;
const CASAS_INDICADOR = 6;

export const DENOMINADORES = ["area_piso", "volume_concreto", "pecas"] as const;
export type Denominador = (typeof DENOMINADORES)[number];
export const SITUACOES_INDICADOR = ["calculado", "custo_fixo", "sem_denominador", "amostra_vazia"] as const;
export type SituacaoIndicador = (typeof SITUACOES_INDICADOR)[number];

const UNIDADE_DO_DENOMINADOR: Record<Denominador, string> = { area_piso: "m²", volume_concreto: "m³", pecas: "un" };
const FALTA_DO_DENOMINADOR: Record<Denominador, string> = {
  area_piso: "obra sem área de piso revisada",
  volume_concreto: "obra sem volume de concreto estrutural (m³) nos itens",
  pecas: "obra sem o número de peças (un) deste serviço nos itens",
};
const NOME_DO_DENOMINADOR: Record<Denominador, string> = {
  area_piso: "área de piso", volume_concreto: "volume de concreto", pecas: "número de peças",
};

interface RegraDoServico {
  padrao: RegExp;
  chave: string;
  descricao: string;
  denominador: Denominador | null;
  /** Unidades (já normalizadas) em que o indicador faz sentido. */
  unidades: string[];
}

/** As mesmas regras e a mesma ordem de `frontend/lib/materiais.ts`: a `chave` precisa bater com a do quadro de materiais. */
const REGRAS: RegraDoServico[] = [
  { padrao: /conc\w*\.?\s*magro|lastro/i, chave: "concreto-magro", descricao: "Concreto magro (lastro)", denominador: "area_piso", unidades: ["m³"] },
  { padrao: /piso/i, chave: "piso-industrial", descricao: "Piso industrial de concreto", denominador: "area_piso", unidades: ["m²", "m³"] },
  {
    padrao: /conc\w*\.?.*fck\s*[-=]?\s*30/i, chave: "concreto-fck30", descricao: "Concreto estrutural fck 30 MPa",
    denominador: "area_piso", unidades: ["m³"],
  },
  { padrao: /a[çc]o\s*ca\s*-?\s*50/i, chave: "aco-ca50", descricao: "Aço CA-50", denominador: "volume_concreto", unidades: ["kg"] },
  { padrao: /a[çc]o\s*ca\s*-?\s*60/i, chave: "aco-ca60", descricao: "Aço CA-60", denominador: "volume_concreto", unidades: ["kg"] },
  { padrao: /f[oô]rma/i, chave: "forma-madeira", descricao: "Fôrma de madeira", denominador: "volume_concreto", unidades: ["m²"] },
  { padrao: /h[ée]lice/i, chave: "estaca-helice", descricao: "Estaca hélice contínua Ø 40 cm", denominador: "pecas", unidades: ["m"] },
  {
    padrao: /pr[ée]\s*-?\s*moldada/i, chave: "estaca-pre-moldada", descricao: "Estaca pré-moldada 25 × 25 cm",
    denominador: "pecas", unidades: ["m"],
  },
  { padrao: /telha/i, chave: "telha-trapezoidal", descricao: "Telha metálica trapezoidal", denominador: "area_piso", unidades: ["m²"] },
  {
    padrao: /estr\w*\.?\s*met/i, chave: "estrutura-metalica", descricao: "Estrutura metálica de cobertura",
    denominador: "area_piso", unidades: ["kg"],
  },
  { padrao: /escav/i, chave: "escavacao", descricao: "Escavação mecânica", denominador: null, unidades: [] },
];

const CUSTO_FIXO = /mobiliza|canteiro/i;
const CONCRETO_ESTRUTURAL = /conc/i;
const NAO_ESTRUTURAL = /magro|lastro|piso/i;

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const UNIDADES: Record<string, string> = {
  m3: "m³", "m³": "m³", m2: "m²", "m²": "m²", m: "m", ml: "m", kg: "kg", un: "un", und: "un", pc: "un",
};

/** Unidade como o quadro de materiais normaliza: `t` vira `kg` (quantidade × 1000). */
function normalizarUnidade(unidade: string, quantidade: Racional) {
  const u = semAcento(unidade).toLowerCase().replace(/\s+/g, "");
  if (u === "t" || u === "ton") return { unidade: "kg", quantidade: multiplicar(quantidade, inteiro(1000)) };
  return { unidade: UNIDADES[u] ?? unidade, quantidade };
}

function servicoDa(descricao: string) {
  const regra = REGRAS.find((r) => r.padrao.test(descricao));
  if (regra) return { chave: regra.chave, descricao: regra.descricao, regra };
  return { chave: semAcento(descricao).toLowerCase().replace(/[^a-z0-9]+/g, "-"), descricao: descricao.trim(), regra: null };
}

export interface ItemParaIndicador {
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
}

export interface ReferenciaDoIndicador {
  origem: OrigemReferencia;
  obra_id: number | null;
  modelo_versao_id: number | null;
  nome: string;
}

export interface ObraParaIndicador extends ReferenciaDoIndicador {
  area_m2: string | null;
  itens: ItemParaIndicador[];
}

export interface UsoNoIndicador extends ReferenciaDoIndicador {
  quantidade: string;
  denominador: string;
  indicador: string;
}

export interface ReferenciaSemDenominador extends ReferenciaDoIndicador {
  quantidade: string;
  motivo: string;
}

export interface IndicadorHistorico {
  /** `<serviço>|<unidade>`, a mesma chave do quadro de materiais. */
  chave: string;
  descricao: string;
  unidade: string;
  situacao: SituacaoIndicador;
  denominador: Denominador | null;
  /** Ex.: `kg/m³`. Nulo sem denominador. */
  unidade_indicador: string | null;
  amostra: number;
  /** Mediana dos indicadores das obras usadas. Nulo sem amostra. */
  indicador: string | null;
  media: string | null;
  /** Mínimo e máximo; nulo com menos de duas obras. */
  dispersao: { minimo: string; maximo: string } | null;
  obras_usadas: UsoNoIndicador[];
  obras_sem_denominador: ReferenciaSemDenominador[];
  /** Por que não há indicador. Nulo quando calculado. */
  motivo: string | null;
}

const texto = (valor: Racional, casas: number) => enxuto(valor, casas).texto;
const positivo = (valor: Racional | null): valor is Racional => valor !== null && comparar(valor, ZERO) > 0;

function lerQuantidade(bruto: string | null) {
  return bruto === null ? null : lerRacional(bruto.trim());
}

interface Linha {
  chave: string;
  servico: string;
  unidade: string;
  regra: RegraDoServico | null;
  quantidade: Racional;
  /** Mobilização, canteiro ou verba: nunca escala com a obra. */
  fixo: boolean;
}

const VERBA = new Set(["vb", "verba", "gl", "global"]);

function linhasDa(obra: ObraParaIndicador): Linha[] {
  return obra.itens.flatMap((item) => {
    const quantidade = lerQuantidade(item.quantidade);
    if (quantidade === null) return [];
    const { chave, descricao, regra } = servicoDa(item.descricao);
    const norm = normalizarUnidade(item.unidade ?? "", quantidade);
    const fixo = CUSTO_FIXO.test(item.descricao) || VERBA.has(norm.unidade.toLowerCase());
    return [{ chave: `${chave}|${norm.unidade}`, servico: descricao, unidade: norm.unidade, regra, quantidade: norm.quantidade, fixo }];
  });
}

function volumeDeConcreto(obra: ObraParaIndicador): Racional | null {
  let total: Racional | null = null;
  for (const item of obra.itens) {
    const quantidade = lerQuantidade(item.quantidade);
    if (quantidade === null || !CONCRETO_ESTRUTURAL.test(item.descricao) || NAO_ESTRUTURAL.test(item.descricao)) continue;
    const norm = normalizarUnidade(item.unidade ?? "", quantidade);
    if (norm.unidade === "m³") total = total === null ? norm.quantidade : somar(total, norm.quantidade);
  }
  return total;
}

function denominadorDa(obra: ObraParaIndicador, linhas: Linha[], regra: RegraDoServico): Racional | null {
  if (regra.denominador === "area_piso") return obra.area_m2 === null ? null : lerRacional(obra.area_m2.trim());
  if (regra.denominador === "volume_concreto") return volumeDeConcreto(obra);
  const pecas = linhas.filter((l) => l.regra === regra && l.unidade === "un");
  return pecas.length ? pecas.reduce((total, l) => somar(total, l.quantidade), ZERO) : null;
}

function mediana(valores: Racional[]): Racional {
  const ordenados = [...valores].sort(comparar);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 ? ordenados[meio] : dividir(somar(ordenados[meio - 1], ordenados[meio]), inteiro(2));
}

const referencia = ({ origem, obra_id, modelo_versao_id, nome }: ReferenciaDoIndicador): ReferenciaDoIndicador =>
  ({ origem, obra_id, modelo_versao_id, nome });

interface Grupo {
  chave: string;
  descricao: string;
  unidade: string;
  regra: RegraDoServico | null;
  fixo: boolean;
  porObra: { obra: ObraParaIndicador; linhas: Linha[]; quantidade: Racional }[];
}

function motivoSemIndicador(grupo: Grupo): { situacao: SituacaoIndicador; motivo: string } | null {
  if (grupo.fixo) {
    return { situacao: "custo_fixo", motivo: "custo fixo (mobilização, canteiro ou verba): não se extrapola pela área; exige regra própria" };
  }
  if (!grupo.regra?.denominador) {
    return { situacao: "sem_denominador", motivo: "serviço sem denominador pertinente definido (área de piso, volume de concreto ou número de peças)" };
  }
  if (!grupo.regra.unidades.includes(grupo.unidade)) {
    return {
      situacao: "sem_denominador",
      motivo: `unidade ${grupo.unidade || "não informada"} sem regra de indicador por ${NOME_DO_DENOMINADOR[grupo.regra.denominador]} para este serviço`,
    };
  }
  return null;
}

function indicadorDo(grupo: Grupo): IndicadorHistorico {
  const base = { chave: grupo.chave, descricao: grupo.descricao, unidade: grupo.unidade };
  const sem = motivoSemIndicador(grupo);
  if (sem) {
    return {
      ...base, ...sem, denominador: null, unidade_indicador: null, amostra: 0, indicador: null, media: null, dispersao: null,
      obras_usadas: [], obras_sem_denominador: [],
    };
  }
  const regra = grupo.regra as RegraDoServico & { denominador: Denominador };
  const usadas: UsoNoIndicador[] = [];
  const valores: Racional[] = [];
  const semDenominador: ReferenciaSemDenominador[] = [];
  for (const { obra, linhas, quantidade } of grupo.porObra) {
    const denominador = denominadorDa(obra, linhas, regra);
    if (!positivo(denominador)) {
      semDenominador.push({ ...referencia(obra), quantidade: texto(quantidade, CASAS_QUANTIDADE), motivo: FALTA_DO_DENOMINADOR[regra.denominador] });
      continue;
    }
    const valor = dividir(quantidade, denominador);
    valores.push(valor);
    usadas.push({
      ...referencia(obra), quantidade: texto(quantidade, CASAS_QUANTIDADE), denominador: texto(denominador, CASAS_QUANTIDADE),
      indicador: texto(valor, CASAS_INDICADOR),
    });
  }
  const comuns = {
    ...base, denominador: regra.denominador, unidade_indicador: `${grupo.unidade}/${UNIDADE_DO_DENOMINADOR[regra.denominador]}`,
    amostra: usadas.length, obras_usadas: usadas, obras_sem_denominador: semDenominador,
  };
  if (!valores.length) {
    return {
      ...comuns, situacao: "amostra_vazia", indicador: null, media: null, dispersao: null,
      motivo: `nenhuma obra com ${NOME_DO_DENOMINADOR[regra.denominador]} para extrapolar`,
    };
  }
  const ordenados = [...valores].sort(comparar);
  const soma = valores.reduce((total, v) => somar(total, v), ZERO);
  return {
    ...comuns, situacao: "calculado", motivo: null,
    indicador: texto(mediana(valores), CASAS_INDICADOR),
    media: texto(dividir(soma, inteiro(valores.length)), CASAS_INDICADOR),
    dispersao: valores.length < 2 ? null : {
      minimo: texto(ordenados[0], CASAS_INDICADOR), maximo: texto(ordenados[ordenados.length - 1], CASAS_INDICADOR),
    },
  };
}

/** Um indicador por serviço e unidade, somando as linhas do mesmo serviço em cada obra. Ordem: mais obras primeiro. */
export function calcularIndicadores(obras: ObraParaIndicador[]): IndicadorHistorico[] {
  const grupos = new Map<string, Grupo>();
  for (const obra of obras) {
    const linhas = linhasDa(obra);
    for (const linha of linhas) {
      let grupo = grupos.get(linha.chave);
      if (!grupo) {
        grupo = { chave: linha.chave, descricao: linha.servico, unidade: linha.unidade, regra: linha.regra, fixo: linha.fixo, porObra: [] };
        grupos.set(linha.chave, grupo);
      }
      grupo.fixo ||= linha.fixo;
      const daObra = grupo.porObra.find((p) => p.obra === obra);
      if (daObra) daObra.quantidade = somar(daObra.quantidade, linha.quantidade);
      else grupo.porObra.push({ obra, linhas, quantidade: linha.quantidade });
    }
  }
  return [...grupos.values()]
    .sort((a, b) => b.porObra.length - a.porObra.length || a.descricao.localeCompare(b.descricao))
    .map(indicadorDo);
}
