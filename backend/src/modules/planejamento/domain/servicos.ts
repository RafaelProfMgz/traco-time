import { createHash } from "node:crypto";
import { aparar, ehObjeto, prefixo } from "./assistente";
import { UM, dividir, enxuto, fixo, inteiro, lerRacional, multiplicar, somar, type Racional } from "./decimal";
import { RevisaoInvalida, type CampoDoPedido, type Natureza, type PedidoRevisavel } from "./pedido";

/* ---------- composição: o contrato que o acervo entrega ---------- */

export const ORIGENS_COMPOSICAO = ["empresa", "comum"] as const;
export type OrigemComposicao = (typeof ORIGENS_COMPOSICAO)[number];
export const TIPOS_DE_ITEM = ["material", "mao_de_obra", "equipamento", "servico"] as const;
export type TipoDeItem = (typeof TIPOS_DE_ITEM)[number];
export const USOS_DE_CUSTO = ["fechado", "filhos"] as const;

export interface ItemComposicao {
  tipo: TipoDeItem;
  codigo: string;
  descricao: string;
  unidade: string;
  /** Decimal em texto, por unidade da composição. */
  coeficiente: string;
  especialidade: string | null;
  perda_pct: string | null;
  /** O coeficiente já traz a perda: ela não é aplicada de novo. */
  perda_inclusa_no_coeficiente: boolean;
  composicao_filha_codigo: string | null;
}

export interface Composicao {
  /** UUID da versão. */
  id: string;
  versao: number;
  codigo: string;
  descricao: string;
  unidade: string;
  origem: OrigemComposicao;
  /** `AAAA-MM-DD`. */
  vigente_desde: string;
  /** `fechado`: o custo é o da própria composição. `filhos`: o custo é a soma dos itens. */
  usa_custo: (typeof USOS_DE_CUSTO)[number];
  itens: ItemComposicao[];
}

export const DETALHE_COMPOSICOES_INDISPONIVEIS = "Composições indisponíveis";

/** A fonte das composições falhou: vira 503, nunca lista vazia. */
export class ComposicoesIndisponiveis extends Error {
  constructor() {
    super(DETALHE_COMPOSICOES_INDISPONIVEIS);
  }
}

export const MENSAGEM_COMPOSICOES_SEM_PERMISSAO = "sem permissão para ver composições";

/** O acervo recusou as composições porque o ator não tem `insumo:ver`: vira pendência por serviço, nunca lista vazia. */
export class ComposicoesSemPermissao extends Error {
  constructor() {
    super(MENSAGEM_COMPOSICOES_SEM_PERMISSAO);
  }
}

/** Mesma regra de `CODIGO_COMPOSICAO` do acervo: letras e dígitos, separados por um `.`, `_` ou `-`. */
export const CODIGO_COMPOSICAO = /^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$/;

/* ---------- preço: o que o resolvedor do acervo aceita ---------- */

export const FONTES_DE_PRECO = ["tabela_propria", "fornecedor", "cotacao_externa", "sinapi"] as const;
export type FonteDePreco = (typeof FONTES_DE_PRECO)[number];
/** Fontes que dão preço a uma linha: `cotacao_externa` ainda não tem provedor e cede à seguinte com aviso. */
export const FONTES_COM_PRECO = ["tabela_propria", "fornecedor", "sinapi"] as const;
/** As fontes padrão do acervo, quando o pedido não lista outras e a empresa não salvou política. */
export const FONTES_PADRAO_DE_PRECO: readonly FonteDePreco[] = ["tabela_propria", "fornecedor"];
export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export const REGIMES = ["desonerado", "nao_desonerado"] as const;

export interface ParametrosSinapiDoCalculo {
  uf: (typeof UFS)[number];
  regime: (typeof REGIMES)[number];
  /** Competência `AAAA-MM`; ausente vale o mês da data-base. */
  mes?: string;
}

/** Composição filha mais funda que é expandida; a de cima é a profundidade 0. */
export const MAX_PROFUNDIDADE = 8;
export const MAX_SERVICOS = 50;
const CASAS = 4;

/* ---------- unidades ---------- */

const APELIDOS: Record<string, string> = {
  "m³": "m³", m3: "m³", "m^3": "m³",
  "m²": "m²", m2: "m²", "m^2": "m²",
  m: "m", h: "h", hr: "h", hora: "h", horas: "h",
  vb: "vb", verba: "vb", gl: "vb", global: "vb",
  kg: "kg", t: "t", un: "un", und: "un", unidade: "un",
};

/** Símbolo único da unidade, para comparar e agregar. Unidade sem apelido conhecido fica como veio, aparada. */
export const unidadeCanonica = (unidade: string) => {
  const limpa = aparar(unidade);
  return APELIDOS[limpa.toLowerCase().replaceAll(" ", "")] ?? limpa;
};

/* ---------- regras de medição ---------- */

export const REGRAS_DE_MEDICAO = ["area_x_espessura", "verba"] as const;
export type RegraDeMedicao = (typeof REGRAS_DE_MEDICAO)[number];

interface Regra {
  unidade: string;
  formula: string;
  campos: CampoDoPedido[];
  conta: (valores: Racional[]) => Racional;
  texto: (valores: string[]) => string;
}

const REGRAS: Record<RegraDeMedicao, Regra> = {
  area_x_espessura: {
    unidade: "m³", formula: "área do piso (m²) × espessura (m)", campos: ["area", "espessura"],
    conta: ([area, espessura]) => multiplicar(area, espessura), texto: ([area, espessura]) => `${area} m² × ${espessura} m`,
  },
  verba: {
    unidade: "vb", formula: "verba fixa: 1 vb, não depende das medidas", campos: [],
    conta: () => UM, texto: () => "1 vb",
  },
};

/** Só entra na conta medida com evidência ou confirmada; `inferido` é sugestão do modelo e vira pendência. */
const NATUREZAS_MEDIVEIS: readonly Natureza[] = ["declarado", "extraido", "confirmado"];

/* ---------- entrada ---------- */

export interface AjusteManual {
  quantidade: string;
  justificativa: string;
}

export interface ServicoPedido {
  codigo: string;
  medicao: RegraDeMedicao | null;
  ajuste_manual: AjusteManual | null;
  /** `chave_medicao` devolvida no cálculo anterior deste serviço. */
  chave_medicao_anterior: string | null;
}

export interface PedidoDeCalculo {
  data_base: string;
  servicos: ServicoPedido[];
  /** Ordem das fontes de preço; nulo usa a política padrão do acervo. */
  fontes: FonteDePreco[] | null;
  sinapi: ParametrosSinapiDoCalculo | null;
}

type Loc = (string | number)[];
const invalida = (loc: Loc, mensagem: string, entrada: unknown): never => {
  throw new RevisaoInvalida(loc, mensagem, entrada);
};

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const HASH = /^[0-9a-f]{64}$/;
const QUANTIDADE = /^\d{1,12}(?:\.\d{1,6})?$/;
const CODIGO_MAXIMO = 60;
const JUSTIFICATIVA = { minimo: 3, maximo: 500 };
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function lerData(valor: unknown): string {
  const partes = typeof valor === "string" ? DATA.exec(valor) : null;
  if (!partes) return invalida(["body", "data_base"], "data_base deve ser uma data AAAA-MM-DD", valor);
  const [, ano, mes, dia] = partes.map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) {
    invalida(["body", "data_base"], "data_base não é uma data válida", valor);
  }
  return valor as string;
}

function lerAjuste(bruto: unknown, loc: Loc): AjusteManual | null {
  if (bruto === undefined || bruto === null) return null;
  if (!ehObjeto(bruto)) return invalida(loc, "deve ser um objeto ou null", bruto);
  const texto = typeof bruto.quantidade === "string" ? aparar(bruto.quantidade) : "";
  const quantidade = QUANTIDADE.test(texto) ? lerRacional(texto) : null;
  if (!quantidade) return invalida([...loc, "quantidade"], "quantidade deve ser um decimal em texto, zero ou mais, ex.: \"120.5\"", bruto.quantidade);
  const justificativa = typeof bruto.justificativa === "string" ? aparar(bruto.justificativa) : "";
  if ([...justificativa].length < JUSTIFICATIVA.minimo || [...justificativa].length > JUSTIFICATIVA.maximo) {
    invalida([...loc, "justificativa"], `justificativa obrigatória, de ${JUSTIFICATIVA.minimo} a ${JUSTIFICATIVA.maximo} caracteres`, bruto.justificativa);
  }
  return { quantidade: fixo(quantidade, CASAS).texto, justificativa };
}

function lerFontes(valor: unknown): FonteDePreco[] | null {
  if (valor === undefined || valor === null) return null;
  if (!Array.isArray(valor) || !valor.length) return invalida(["body", "fontes"], `fontes: uma lista com ${FONTES_DE_PRECO.join(", ")}`, valor);
  valor.forEach((fonte, i) => {
    if (!(FONTES_DE_PRECO as readonly unknown[]).includes(fonte)) invalida(["body", "fontes", i], `fonte deve ser ${FONTES_DE_PRECO.join(", ")}`, fonte);
  });
  if (new Set(valor).size !== valor.length) invalida(["body", "fontes"], "fonte de preço repetida", valor);
  return valor as FonteDePreco[];
}

function lerSinapi(valor: unknown, fontes: FonteDePreco[] | null, dataBase: string): ParametrosSinapiDoCalculo | null {
  const habilitada = fontes?.includes("sinapi") ?? false;
  if (valor === undefined || valor === null) {
    return habilitada ? invalida(["body", "sinapi"], "a fonte sinapi exige sinapi.uf e sinapi.regime", null) : null;
  }
  if (!habilitada) return invalida(["body", "sinapi"], "sinapi só vale com a fonte sinapi em fontes", valor);
  if (!ehObjeto(valor)) return invalida(["body", "sinapi"], "deve ser um objeto ou null", valor);
  const uf = typeof valor.uf === "string" ? aparar(valor.uf).toUpperCase() : "";
  if (!(UFS as readonly string[]).includes(uf)) invalida(["body", "sinapi", "uf"], "uf deve ser a sigla de uma UF, ex.: MT", valor.uf);
  if (!(REGIMES as readonly unknown[]).includes(valor.regime)) {
    invalida(["body", "sinapi", "regime"], `regime deve ser ${REGIMES.join(" ou ")}`, valor.regime);
  }
  const lido: ParametrosSinapiDoCalculo = { uf: uf as ParametrosSinapiDoCalculo["uf"], regime: valor.regime as ParametrosSinapiDoCalculo["regime"] };
  if (valor.mes === undefined || valor.mes === null) return lido;
  if (typeof valor.mes !== "string" || !MES.test(valor.mes)) return invalida(["body", "sinapi", "mes"], "mes deve ser AAAA-MM", valor.mes);
  if (valor.mes > dataBase.slice(0, 7)) invalida(["body", "sinapi", "mes"], "mes não pode ser posterior ao mês da data-base", valor.mes);
  return { ...lido, mes: valor.mes };
}

/**
 * Lê a lista de serviços (cada um com a regra de medição, a quantidade adotada à mão com justificativa, ou as duas) e a
 * política de preço opcional (`fontes` e `sinapi`).
 */
export function lerPedidoDeCalculo(bruto: { data_base: unknown; servicos: unknown; fontes?: unknown; sinapi?: unknown }): PedidoDeCalculo {
  const data_base = lerData(bruto.data_base);
  const lista = bruto.servicos;
  if (!Array.isArray(lista) || !lista.length || lista.length > MAX_SERVICOS) {
    return invalida(["body", "servicos"], `informe de 1 a ${MAX_SERVICOS} serviços`, lista);
  }
  const vistos = new Set<string>();
  const servicos = lista.map((item, i): ServicoPedido => {
    const loc: Loc = ["body", "servicos", i];
    if (!ehObjeto(item)) return invalida(loc, "deve ser um objeto", item);
    const codigo = typeof item.codigo === "string" ? aparar(item.codigo) : "";
    if (!codigo || [...codigo].length > CODIGO_MAXIMO) invalida([...loc, "codigo"], `codigo da composição, de 1 a ${CODIGO_MAXIMO} caracteres`, item.codigo);
    if (!CODIGO_COMPOSICAO.test(codigo)) {
      invalida([...loc, "codigo"], "codigo da composição: letras e dígitos, separados por um ponto, hífen ou sublinhado", item.codigo);
    }
    if (vistos.has(codigo)) invalida([...loc, "codigo"], "serviço repetido", item.codigo);
    vistos.add(codigo);
    const medicao = item.medicao === undefined || item.medicao === null ? null
      : (REGRAS_DE_MEDICAO as readonly unknown[]).includes(item.medicao) ? item.medicao as RegraDeMedicao
        : invalida([...loc, "medicao"], `medicao deve ser ${REGRAS_DE_MEDICAO.join(" ou ")}`, item.medicao);
    const ajuste_manual = lerAjuste(item.ajuste_manual, [...loc, "ajuste_manual"]);
    if (medicao === null && ajuste_manual === null) invalida(loc, "informe medicao, ajuste_manual ou os dois", item);
    const anterior = item.chave_medicao_anterior;
    const chave_medicao_anterior = anterior === undefined || anterior === null ? null
      : typeof anterior === "string" && HASH.test(anterior) ? anterior
        : invalida([...loc, "chave_medicao_anterior"], "chave_medicao_anterior inválida", anterior);
    return { codigo: prefixo(codigo, CODIGO_MAXIMO), medicao, ajuste_manual, chave_medicao_anterior };
  });
  const fontes = lerFontes(bruto.fontes);
  return { data_base, servicos, fontes, sinapi: lerSinapi(bruto.sinapi, fontes, data_base) };
}

const sha256 = (valor: unknown) => createHash("sha256").update(JSON.stringify(valor)).digest("hex");

/**
 * Identificador da geração: SHA-256 da entrada normalizada (empresa, revisão do pedido, data-base, serviços em ordem de
 * código e política de preço). Repetir a mesma solicitação dá o mesmo id, para quem grava o resultado não duplicar.
 */
export function idDaGeracao(empresa: string, revisaoId: string, pedido: PedidoDeCalculo): string {
  const servicos = [...pedido.servicos].sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0))
    .map((s) => [s.codigo, s.medicao, s.ajuste_manual && [s.ajuste_manual.quantidade, s.ajuste_manual.justificativa], s.chave_medicao_anterior]);
  const sinapi = pedido.sinapi && [pedido.sinapi.uf, pedido.sinapi.regime, pedido.sinapi.mes ?? null];
  return sha256(["traco-geracao-servicos-1", empresa.toLowerCase(), revisaoId, pedido.data_base, servicos, pedido.fontes, sinapi]);
}

/* ---------- resultado ---------- */

export const TIPOS_DE_PENDENCIA = [
  "medida_ausente", "medida_em_conflito", "medida_inferida", "unidade_incompativel", "composicao_ausente",
  "coeficiente_ausente", "perda_invalida", "ciclo", "profundidade_excedida", "conflito_ajuste_manual",
  "composicao_sem_permissao", "preco_pendente", "preco_sem_permissao",
] as const;
export type TipoDePendencia = (typeof TIPOS_DE_PENDENCIA)[number];

/** O que falta para avançar, localizado no serviço e, quando cabe, na composição, no item ou no campo do pedido. */
export interface PendenciaDoServico {
  tipo: TipoDePendencia;
  servico: string;
  composicao: string | null;
  item: string | null;
  campo: CampoDoPedido | null;
  mensagem: string;
}

export interface ParametroDaMedicao {
  campo: CampoDoPedido;
  valor: string;
  unidade: string | null;
  natureza: Natureza;
}

export interface ContribuicaoDoInsumo {
  composicao: string;
  composicao_versao: number;
  coeficiente: string;
  perda_pct: string | null;
  perda_aplicada: boolean;
  quantidade: string;
}

export interface InsumoCalculado {
  tipo: TipoDeItem;
  codigo: string;
  descricao: string;
  unidade: string;
  quantidade: string;
  /** Uma linha por composição e item que somou nesta quantidade. */
  origens: ContribuicaoDoInsumo[];
}

export interface HorasDaEspecialidade {
  especialidade: string | null;
  horas: string;
}

export interface OrigemDoServico {
  /** UUID da versão da composição. */
  composicao_id: string;
  codigo: string;
  descricao: string;
  versao: number;
  origem: OrigemComposicao;
  unidade: string;
  vigente_desde: string;
  usa_custo: Composicao["usa_custo"];
}

export type Recalculo = "inalterado" | "medida_alterada";

export interface ServicoCalculado {
  codigo: string;
  medicao: RegraDeMedicao | null;
  quantidade_calculada: string | null;
  quantidade_adotada: string | null;
  unidade: string | null;
  formula: string | null;
  conta: string | null;
  parametros: ParametroDaMedicao[];
  ajuste_manual: AjusteManual | null;
  origem: OrigemDoServico | null;
  /** `composicao`: preço da composição fechada. `insumos`: soma das linhas de `insumos`. Nulo sem composição. */
  custo_pela: "composicao" | "insumos" | null;
  insumos: InsumoCalculado[];
  horas_por_especialidade: HorasDaEspecialidade[];
  /** Hash da regra e das medidas usadas: muda só quando uma medida desta conta muda. */
  chave_medicao: string | null;
  recalculo: Recalculo | null;
  pendencias: PendenciaDoServico[];
}

export interface CalculoDeServicos {
  geracao_id: string;
  revisao_id: string;
  data_base: string;
  servicos: ServicoCalculado[];
  /** Serviços cuja medida mudou desde `chave_medicao_anterior`. */
  afetados: string[];
}

/* ---------- conta ---------- */

const NAO_NEGATIVO = /^\d{1,15}(?:\.\d{1,10})?$/;
const lerNaoNegativo = (texto: unknown) => (typeof texto === "string" && NAO_NEGATIVO.test(aparar(texto)) ? lerRacional(aparar(texto)) : null);
const CEM = inteiro(100);

interface Acumulador {
  servico: string;
  composicoes: Map<string, Composicao>;
  pendencias: PendenciaDoServico[];
  insumos: Map<string, { linha: Omit<InsumoCalculado, "quantidade">; quantidade: Racional }>;
  horas: Map<string | null, Racional>;
}

function pendencia(a: Acumulador, tipo: TipoDePendencia, mensagem: string, local: Partial<Pick<PendenciaDoServico, "composicao" | "item" | "campo">> = {}) {
  a.pendencias.push({ tipo, servico: a.servico, composicao: local.composicao ?? null, item: local.item ?? null, campo: local.campo ?? null, mensagem });
}

function acumular(a: Acumulador, composicao: Composicao, item: ItemComposicao, quantidade: Racional, contribuicao: Omit<ContribuicaoDoInsumo, "quantidade">) {
  const unidade = unidadeCanonica(item.unidade);
  const chave = `${item.codigo}\u0000${unidade}`;
  const atual = a.insumos.get(chave) ?? {
    linha: { tipo: item.tipo, codigo: item.codigo, descricao: item.descricao, unidade, origens: [] },
    quantidade: inteiro(0),
  };
  atual.quantidade = somar(atual.quantidade, quantidade);
  atual.linha.origens.push({ ...contribuicao, quantidade: fixo(quantidade, CASAS).texto });
  a.insumos.set(chave, atual);
  if (item.tipo !== "mao_de_obra") return;
  if (unidade !== "h") {
    pendencia(a, "unidade_incompativel", `mão de obra ${item.codigo} em ${item.unidade}: as horas por especialidade exigem h`, {
      composicao: composicao.codigo, item: item.codigo,
    });
    return;
  }
  const especialidade = item.especialidade === null ? null : aparar(item.especialidade) || null;
  a.horas.set(especialidade, somar(a.horas.get(especialidade) ?? inteiro(0), quantidade));
}

/**
 * Quantidade × coeficiente de cada item, com a perda aplicada uma vez (nunca quando já está no coeficiente). Item com
 * composição filha: `filhos` expande os itens dela e não soma a linha do serviço; `fechado` fica como serviço auxiliar,
 * sem abrir os itens, para o custo não contar duas vezes. Coeficiente, perda ou filha ausentes viram pendência, nunca zero.
 */
function expandir(a: Acumulador, composicao: Composicao, quantidade: Racional, caminho: string[]) {
  for (const item of composicao.itens) {
    const local = { composicao: composicao.codigo, item: item.codigo };
    const coeficiente = lerNaoNegativo(item.coeficiente);
    if (!coeficiente) {
      pendencia(a, "coeficiente_ausente", `coeficiente ausente ou inválido no item ${item.codigo} da composição ${composicao.codigo}`, local);
      continue;
    }
    let consumo = multiplicar(quantidade, coeficiente);
    let perdaAplicada = false;
    if (!item.perda_inclusa_no_coeficiente && item.perda_pct !== null) {
      const perda = lerNaoNegativo(item.perda_pct);
      if (!perda) {
        pendencia(a, "perda_invalida", `perda inválida no item ${item.codigo} da composição ${composicao.codigo}`, local);
        continue;
      }
      consumo = multiplicar(consumo, somar(UM, dividir(perda, CEM)));
      perdaAplicada = true;
    }
    const contribuicao = {
      composicao: composicao.codigo, composicao_versao: composicao.versao, coeficiente: enxuto(coeficiente, 10).texto,
      perda_pct: item.perda_pct, perda_aplicada: perdaAplicada,
    };
    const codigoFilha = item.composicao_filha_codigo;
    if (codigoFilha !== null) {
      if (caminho.includes(codigoFilha)) {
        pendencia(a, "ciclo", `ciclo de composições: ${[...caminho, codigoFilha].join(" → ")}`, local);
        continue;
      }
      if (caminho.length > MAX_PROFUNDIDADE) {
        pendencia(a, "profundidade_excedida", `composição ${codigoFilha} passa de ${MAX_PROFUNDIDADE} níveis de filhas`, local);
        continue;
      }
      const filha = a.composicoes.get(codigoFilha);
      if (!filha) {
        pendencia(a, "composicao_ausente", `composição filha ${codigoFilha} não encontrada na data-base`, { composicao: codigoFilha, item: item.codigo });
        continue;
      }
      if (unidadeCanonica(filha.unidade) !== unidadeCanonica(item.unidade)) {
        pendencia(a, "unidade_incompativel", `item ${item.codigo} em ${item.unidade}, composição filha ${filha.codigo} em ${filha.unidade}`, local);
        continue;
      }
      if (filha.usa_custo === "filhos") {
        expandir(a, filha, consumo, [...caminho, codigoFilha]);
        continue;
      }
    }
    acumular(a, composicao, item, consumo, contribuicao);
  }
}

function medir(pedido: PedidoRevisavel, regra: RegraDeMedicao, a: Acumulador) {
  const definicao = REGRAS[regra];
  const emConflito = new Set(pedido.conflitos.map(({ campo }) => campo));
  const parametros: ParametroDaMedicao[] = [];
  const valores: Racional[] = [];
  for (const campo of definicao.campos) {
    const valor = pedido.campos[campo];
    if (!valor) {
      if (emConflito.has(campo)) pendencia(a, "medida_em_conflito", `as fontes divergem em ${campo}: resolva o conflito no pedido`, { campo });
      else pendencia(a, "medida_ausente", `falta ${campo} no pedido para medir ${regra}`, { campo });
      continue;
    }
    parametros.push({ campo, valor: valor.valor, unidade: valor.unidade, natureza: valor.natureza });
    const numero = lerRacional(valor.valor);
    if (!numero) {
      pendencia(a, "medida_ausente", `${campo} sem valor numérico no pedido`, { campo });
      continue;
    }
    if (!NATUREZAS_MEDIVEIS.includes(valor.natureza)) {
      pendencia(a, "medida_inferida", `${campo} foi inferido, sem evidência na fonte: confirme no pedido`, { campo });
      continue;
    }
    valores.push(numero);
  }
  const chave = sha256(["traco-medicao-1", regra, definicao.campos.map((campo) => {
    const valor = pedido.campos[campo];
    return [campo, valor?.valor ?? null, valor?.unidade ?? null];
  })]);
  if (valores.length !== definicao.campos.length) return { definicao, parametros, chave, quantidade: null, conta: null };
  const quantidade = definicao.conta(valores);
  const texto = fixo(quantidade, CASAS).texto;
  return { definicao, parametros, chave, quantidade, conta: `${definicao.texto(parametros.map(({ valor }) => valor))} = ${texto} ${definicao.unidade}` };
}

function origemDe(c: Composicao): OrigemDoServico {
  return {
    composicao_id: c.id, codigo: c.codigo, descricao: c.descricao, versao: c.versao, origem: c.origem,
    unidade: c.unidade, vigente_desde: c.vigente_desde, usa_custo: c.usa_custo,
  };
}

function calcularServico(
  pedido: PedidoRevisavel, servico: ServicoPedido, composicoes: Map<string, Composicao>, semPermissao: boolean,
): ServicoCalculado {
  const a: Acumulador = { servico: servico.codigo, composicoes, pendencias: [], insumos: new Map(), horas: new Map() };
  const medida = servico.medicao === null ? null : medir(pedido, servico.medicao, a);
  const composicao = composicoes.get(servico.codigo) ?? null;
  if (semPermissao) pendencia(a, "composicao_sem_permissao", MENSAGEM_COMPOSICOES_SEM_PERMISSAO, { composicao: servico.codigo });
  else if (!composicao) pendencia(a, "composicao_ausente", `composição ${servico.codigo} não encontrada na data-base`, { composicao: servico.codigo });
  const unidade = medida?.definicao.unidade ?? (composicao ? unidadeCanonica(composicao.unidade) : null);
  const compativel = !composicao || !medida || unidadeCanonica(composicao.unidade) === medida.definicao.unidade;
  if (!compativel) {
    pendencia(a, "unidade_incompativel", `a medição dá ${medida.definicao.unidade} e a composição ${composicao.codigo} é por ${composicao.unidade}`, {
      composicao: composicao.codigo,
    });
  }
  const recalculo: Recalculo | null = medida && servico.chave_medicao_anterior !== null
    ? (medida.chave === servico.chave_medicao_anterior ? "inalterado" : "medida_alterada") : null;
  if (recalculo === "medida_alterada" && servico.ajuste_manual) {
    pendencia(a, "conflito_ajuste_manual", "a medida mudou depois do ajuste manual: confirme a quantidade adotada ou refaça o ajuste");
  }
  const adotada = servico.ajuste_manual ? lerRacional(servico.ajuste_manual.quantidade) : medida?.quantidade ?? null;
  if (composicao && compativel && adotada) expandir(a, composicao, adotada, [composicao.codigo]);
  const insumos = [...a.insumos.values()].map(({ linha, quantidade }) => ({ ...linha, quantidade: fixo(quantidade, CASAS).texto }));
  const horas_por_especialidade = [...a.horas].sort(([x], [y]) => (x === null ? 1 : y === null ? -1 : x.localeCompare(y)))
    .map(([especialidade, horas]) => ({ especialidade, horas: fixo(horas, CASAS).texto }));
  return {
    codigo: servico.codigo,
    medicao: servico.medicao,
    quantidade_calculada: medida?.quantidade ? fixo(medida.quantidade, CASAS).texto : null,
    quantidade_adotada: adotada ? fixo(adotada, CASAS).texto : null,
    unidade,
    formula: medida?.definicao.formula ?? null,
    conta: medida?.conta ?? null,
    parametros: medida?.parametros ?? [],
    ajuste_manual: servico.ajuste_manual,
    origem: composicao && origemDe(composicao),
    custo_pela: composicao ? (composicao.usa_custo === "fechado" ? "composicao" : "insumos") : null,
    insumos,
    horas_por_especialidade,
    chave_medicao: medida?.chave ?? null,
    recalculo,
    pendencias: a.pendencias,
  };
}

/**
 * Serviços, insumos e horas a partir das medidas do pedido revisado e das composições vigentes na data-base. Com
 * `semPermissao` (o ator não tem `insumo:ver`), cada serviço traz a pendência `composicao_sem_permissao` e nenhum insumo.
 */
export function calcularServicos(
  pedido: PedidoRevisavel, entrada: PedidoDeCalculo, composicoes: Map<string, Composicao>, empresa: string, semPermissao = false,
): CalculoDeServicos {
  const servicos = entrada.servicos.map((servico) => calcularServico(pedido, servico, composicoes, semPermissao));
  return {
    geracao_id: idDaGeracao(empresa, pedido.revisao_id, entrada),
    revisao_id: pedido.revisao_id,
    data_base: entrada.data_base,
    servicos,
    afetados: servicos.filter(({ recalculo }) => recalculo === "medida_alterada").map(({ codigo }) => codigo),
  };
}

/** Códigos das composições filhas citadas, para buscar o nível seguinte. */
export const codigosDasFilhas = (composicoes: Iterable<Composicao>) =>
  [...new Set([...composicoes].flatMap(({ itens }) => itens.flatMap(({ composicao_filha_codigo }) => composicao_filha_codigo ?? [])))];
