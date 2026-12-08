import { createHmac, timingSafeEqual } from "node:crypto";
import { aparar, ehObjeto, prefixo } from "./assistente";
import { normalizar, type Origem } from "./consolidacao";
import { comparar, enxuto, lerRacional, multiplicar, type Racional } from "./decimal";

export const CAMPOS_DO_PEDIDO = [
  "tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao",
] as const;
export type CampoDoPedido = (typeof CAMPOS_DO_PEDIDO)[number];
export const NATUREZAS = ["declarado", "extraido", "inferido", "confirmado"] as const;
export type Natureza = (typeof NATUREZAS)[number];

/** Resultados calculados a partir do pedido, na ordem em que `invalidados` os lista. */
export const RESULTADOS = ["semelhantes", "volume", "itens_por_m2", "precos"] as const;
export type Resultado = (typeof RESULTADOS)[number];

export const DEPENDENTES: Record<CampoDoPedido, readonly Resultado[]> = {
  tipologia: ["semelhantes"],
  cidade: ["precos"],
  uf: ["semelhantes", "precos"],
  area: ["semelhantes", "volume", "itens_por_m2"],
  comprimento: ["semelhantes", "volume"],
  largura: ["semelhantes", "volume"],
  altura: ["semelhantes", "volume"],
  espessura: ["volume"],
  capacidade: ["semelhantes"],
  fundacao: ["semelhantes"],
};

type Base = "m" | "m²" | "t";
const MEDIDAS: Partial<Record<CampoDoPedido, { base: Base; maximo: Racional }>> = {
  area: { base: "m²", maximo: { n: 10n ** 9n, d: 1n } },
  comprimento: { base: "m", maximo: { n: 10n ** 6n, d: 1n } },
  largura: { base: "m", maximo: { n: 10n ** 6n, d: 1n } },
  altura: { base: "m", maximo: { n: 10n ** 6n, d: 1n } },
  espessura: { base: "m", maximo: { n: 10n ** 6n, d: 1n } },
  capacidade: { base: "t", maximo: { n: 10n ** 9n, d: 1n } },
};
export const ehMedida = (campo: CampoDoPedido) => campo in MEDIDAS;

const UNIDADES: Record<string, { base: Base; fator: Racional }> = {
  m: { base: "m", fator: { n: 1n, d: 1n } },
  metro: { base: "m", fator: { n: 1n, d: 1n } },
  metros: { base: "m", fator: { n: 1n, d: 1n } },
  cm: { base: "m", fator: { n: 1n, d: 100n } },
  mm: { base: "m", fator: { n: 1n, d: 1000n } },
  "m²": { base: "m²", fator: { n: 1n, d: 1n } },
  m2: { base: "m²", fator: { n: 1n, d: 1n } },
  "m^2": { base: "m²", fator: { n: 1n, d: 1n } },
  ha: { base: "m²", fator: { n: 10000n, d: 1n } },
  t: { base: "t", fator: { n: 1n, d: 1n } },
  ton: { base: "t", fator: { n: 1n, d: 1n } },
  tonelada: { base: "t", fator: { n: 1n, d: 1n } },
  toneladas: { base: "t", fator: { n: 1n, d: 1n } },
  kg: { base: "t", fator: { n: 1n, d: 1000n } },
};

const LIMITE_TEXTO = 80;
const LIMITE_TRECHO = 200;
const LIMITE_ORIGINAL = 200;
export const MAX_ESPECIFICACOES = 20;
const REVISAO = /^[0-9a-f]{64}$/;

export type Evidencia =
  | { fonte: "pedido"; trecho?: string }
  | { fonte: "anexo"; anexo: number; nome: string; pagina?: number; aba?: string; linha?: number; trecho?: string }
  | { fonte: "usuario" };

export interface ValorDoPedido {
  /** Como estava na fonte ou como o usuário digitou. */
  valor_original: string;
  unidade_original: string | null;
  /** Decimal em texto na unidade normalizada (medidas) ou texto aparado. */
  valor: string;
  unidade: string | null;
  natureza: Natureza;
  origem: Evidencia;
}

export interface Especificacao {
  texto: string;
  natureza: Natureza;
  origem: Evidencia;
}

export interface ConflitoDoPedido {
  campo: CampoDoPedido;
  mensagem: string;
  valores: ValorDoPedido[];
}

export interface PedidoRevisavel {
  revisao_id: string;
  /** Registro persistido com a evidência e autoria conferidas pelo servidor. */
  registro_id?: string;
  revisao_anterior: string | null;
  /** Todos os campos, sempre presentes: `null` é lacuna ou conflito, nunca estimativa. */
  campos: Record<CampoDoPedido, ValorDoPedido | null>;
  especificacoes: Especificacao[];
  conflitos: ConflitoDoPedido[];
  /** Campos sem valor e sem conflito. */
  lacunas: CampoDoPedido[];
}

/** Revisão enviada ou correção recusada: vira 422 sobre `loc`. */
export class RevisaoInvalida extends Error {
  constructor(readonly loc: (string | number)[], mensagem: string, readonly entrada: unknown) {
    super(mensagem);
  }
}

/** Decimal exato em texto, sem zeros à direita. As unidades aceitas só dividem por potências de 10, então sempre termina. */
function decimalExato(valor: Racional) {
  for (let casas = 0; casas < 30; casas++) {
    const { texto, exato } = enxuto(valor, casas);
    if (exato) return texto;
  }
  return enxuto(valor, 30).texto;
}

/**
 * Número escrito em pt-BR: vírgula decimal e ponto de milhar (`1.000,5`). Com os dois separadores, o último é o decimal.
 * shortcut: um só ponto seguido de três dígitos e parte inteira não nula (`1.500`) é lido como milhar, como em pt-BR; um
 * decimal inglês com três casas seria lido errado. O original fica guardado e o usuário pode corrigir o campo.
 */
export function lerNumero(texto: string): Racional | null {
  const limpo = aparar(texto).replaceAll("\u00a0", "");
  let decimal: string | null = null;
  if (/^\d+$/.test(limpo)) decimal = limpo;
  else if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(limpo)) decimal = limpo.replaceAll(".", "").replace(",", ".");
  else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(limpo)) decimal = limpo.replaceAll(",", "");
  else if (/^\d+,\d+$/.test(limpo)) decimal = limpo.replace(",", ".");
  else if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(limpo)) decimal = limpo.replaceAll(".", "");
  else if (/^\d+\.\d+$/.test(limpo)) decimal = limpo;
  return decimal === null ? null : lerRacional(decimal);
}

/** Número do JSON (o modelo e o cliente mandam `number`): ponto decimal, sem expoente. */
function lerNumeroJson(valor: number): Racional | null {
  if (!Number.isFinite(valor) || valor < 0) return null;
  const texto = String(valor);
  return /e/i.test(texto) ? null : lerRacional(texto);
}

const chaveDaUnidade = (unidade: string) => aparar(unidade).toLowerCase().replaceAll(" ", "");

interface MedidaLida {
  valor_original: string;
  unidade_original: string | null;
  valor: string;
  unidade: string;
}

/** Converte para a unidade do campo. Unidade de outra grandeza, negativo ou acima do limite devolve `null`. */
function converter(campo: CampoDoPedido, numero: Racional, unidade: string | null): string | null {
  const medida = MEDIDAS[campo];
  if (!medida) return null;
  const regra = unidade === null ? UNIDADES[medida.base] : UNIDADES[chaveDaUnidade(unidade)];
  if (!regra || regra.base !== medida.base) return null;
  const normalizado = multiplicar(numero, regra.fator);
  if (normalizado.n < 0n || comparar(normalizado, medida.maximo) > 0) return null;
  return decimalExato(normalizado);
}

const NUMERO_COM_UNIDADE = /^\s*([\d.,]+)\s*([^\d\s.,][^\s]*)?\s*$/u;

/** Medida vinda do modelo ou da correção: `number`, ou texto com a unidade junto (`"10 cm"`) ou em `unidade`. */
export function lerMedida(campo: CampoDoPedido, valor: unknown, unidade: unknown): MedidaLida | null {
  const medida = MEDIDAS[campo];
  if (!medida || (unidade !== undefined && unidade !== null && typeof unidade !== "string")) return null;
  let numero: Racional | null = null;
  let original: string;
  let unidadeOriginal = typeof unidade === "string" && aparar(unidade) ? aparar(unidade) : null;
  if (typeof valor === "number") {
    numero = lerNumeroJson(valor);
    original = String(valor);
  } else if (typeof valor === "string") {
    const partes = NUMERO_COM_UNIDADE.exec(valor);
    if (!partes) return null;
    if (partes[2] && unidadeOriginal && chaveDaUnidade(partes[2]) !== chaveDaUnidade(unidadeOriginal)) return null;
    unidadeOriginal ??= partes[2] ?? null;
    numero = lerNumero(partes[1]);
    original = partes[1];
  } else return null;
  if (!numero) return null;
  const normalizado = converter(campo, numero, unidadeOriginal);
  if (normalizado === null) return null;
  return {
    valor_original: prefixo(original, LIMITE_ORIGINAL),
    unidade_original: unidadeOriginal === null ? null : prefixo(unidadeOriginal, 20),
    valor: normalizado,
    unidade: medida.base,
  };
}

/** Texto de um campo: UF em 2 letras maiúsculas; os demais com 1 a 80 caracteres. */
export function lerTexto(campo: CampoDoPedido, valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = aparar(valor);
  if (campo === "uf") return /^[A-Za-z]{2}$/.test(limpo) ? limpo.toUpperCase() : null;
  return limpo && [...limpo].length <= LIMITE_TEXTO ? limpo : null;
}

function lerValorDoCampo(campo: CampoDoPedido, valor: unknown, unidade: unknown): MedidaLida | { valor_original: string; unidade_original: null; valor: string; unidade: null } | null {
  if (ehMedida(campo)) return lerMedida(campo, valor, unidade);
  const texto = lerTexto(campo, valor);
  return texto === null ? null : { valor_original: texto, unidade_original: null, valor: texto, unidade: null };
}

const comparavel = (campo: CampoDoPedido, valor: string) => (ehMedida(campo) || campo === "uf" ? valor : normalizar(valor));

/* ---------- evidência no texto da fonte ---------- */

const UNIDADE_NO_TEXTO = "metros?|m²|m2|m\\^2|mm|cm|m|ha|kg|toneladas?|ton|t";
const MEDIDA_NO_TEXTO = new RegExp(
  `(?<![\\d.,])(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?)\\s*(?:\\|\\s*)?(${UNIDADE_NO_TEXTO})(?![\\p{L}\\p{N}²³])`, "giu",
);
const ABA = /^## Aba (.+)$/;
const PAGINA = /^## Página ([1-9]\d{0,4}|100000)$/u;
const PLANILHA = /\.(csv|xlsx|xls|xlsb)$/i;

/** Linha que abre cada página no texto do anexo quando o leitor separa as páginas. */
export const marcadorDePagina = (numero: number) => `## Página ${numero}`;

interface Achado {
  valor_original: string;
  unidade_original: string | null;
  local: { pagina?: number; aba?: string; linha?: number; trecho: string };
}

/**
 * Linhas do texto lido com a localização que o leitor permite: aba e linha em planilha e texto; página pelo marcador
 * de página (leitor que separa páginas) ou, sem marcador, pelo `\f` do texto do PDF. Sem nenhum dos dois, sem página.
 */
function* linhasDaFonte(texto: string, nome: string | null) {
  const pdf = nome !== null && /\.pdf$/i.test(nome);
  let aba: string | undefined;
  let marcada: number | undefined;
  const paginas = texto.split("\f");
  let numero = 0;
  for (const [indicePagina, pagina] of paginas.entries()) {
    for (const linha of pagina.split(/\r?\n/)) {
      numero++;
      const marcador = ABA.exec(linha);
      if (marcador) aba = aparar(marcador[1]);
      const paginaMarcada = PAGINA.exec(linha);
      if (paginaMarcada) {
        marcada = Number(paginaMarcada[1]);
        continue;
      }
      const trecho = prefixo(aparar(linha), LIMITE_TRECHO);
      if (!trecho) continue;
      const comPagina = marcada !== undefined ? { pagina: marcada } : pdf && paginas.length > 1 ? { pagina: indicePagina + 1 } : {};
      const local = pdf
        ? { ...comPagina, trecho }
        : { ...comPagina, ...(aba && nome !== null && PLANILHA.test(nome) ? { aba } : {}), linha: numero, trecho };
      yield { linha, local };
    }
  }
}

/** Primeira ocorrência, no texto da fonte, de um número com unidade que dá o mesmo valor normalizado. */
function acharMedida(texto: string, nome: string | null, campo: CampoDoPedido, valor: string): Achado | null {
  for (const { linha, local } of linhasDaFonte(texto, nome)) {
    for (const [, numero, unidade] of linha.matchAll(MEDIDA_NO_TEXTO)) {
      const lido = lerNumero(numero);
      if (lido && converter(campo, lido, unidade) === valor) return { valor_original: numero, unidade_original: unidade, local };
    }
  }
  return null;
}

function acharTexto(texto: string, nome: string | null, procurado: string): Achado | null {
  const alvo = normalizar(procurado).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const padrao = new RegExp(`(?<![\\p{L}\\p{N}])${alvo}(?![\\p{L}\\p{N}])`, "u");
  for (const { linha, local } of linhasDaFonte(texto, nome)) {
    if (padrao.test(normalizar(linha))) return { valor_original: procurado, unidade_original: null, local };
  }
  return null;
}

/* ---------- pedido a partir das fontes ---------- */

export interface FonteDoPedido {
  origem: Origem;
  /** Texto que o modelo leu desta fonte: o pedido digitado ou o texto do anexo. */
  texto: string;
  /** O que o modelo disse que esta fonte informa. */
  dados: Record<string, unknown>;
}

function evidencia(origem: Origem, achado: Achado | null): Evidencia {
  if (origem.fonte === "pedido") return achado ? { fonte: "pedido", trecho: achado.local.trecho } : { fonte: "pedido" };
  return { fonte: "anexo", anexo: origem.anexo, nome: origem.nome, ...(achado ? achado.local : {}) };
}

/**
 * Valor que o modelo atribuiu à fonte, conferido no texto dela. Achado no texto: `declarado` (pedido digitado) ou
 * `extraido` (anexo), com o trecho. Não achado: `inferido`, sem trecho. Valor inválido é descartado.
 */
function citacao(fonte: FonteDoPedido, campo: CampoDoPedido): ValorDoPedido | null {
  const bruto = fonte.dados[campo];
  if (bruto === undefined || bruto === null || bruto === "") return null;
  const lido = lerValorDoCampo(campo, bruto, undefined);
  if (!lido) return null;
  const nome = fonte.origem.fonte === "anexo" ? fonte.origem.nome : null;
  const achado = ehMedida(campo) ? acharMedida(fonte.texto, nome, campo, lido.valor) : acharTexto(fonte.texto, nome, lido.valor);
  return {
    valor_original: achado?.valor_original ?? lido.valor_original,
    unidade_original: achado ? achado.unidade_original : lido.unidade_original,
    valor: lido.valor,
    unidade: lido.unidade,
    natureza: achado ? (fonte.origem.fonte === "pedido" ? "declarado" : "extraido") : "inferido",
    origem: evidencia(fonte.origem, achado),
  };
}

const mensagemDoConflito = (campo: CampoDoPedido) => `As fontes do pedido divergem em ${campo}: qual valor vale?`;

/** Pedido revisável com o que cada fonte informou. Valores diferentes entre fontes viram conflito; campo sem fonte fica `null`. */
export function pedidoDasFontes(fontes: FonteDoPedido[], empresa: string, segredo: string): PedidoRevisavel {
  const campos = Object.fromEntries(CAMPOS_DO_PEDIDO.map((campo) => [campo, null])) as PedidoRevisavel["campos"];
  const conflitos: ConflitoDoPedido[] = [];
  for (const campo of CAMPOS_DO_PEDIDO) {
    const citacoes = fontes.flatMap((fonte) => citacao(fonte, campo) ?? []);
    if (!citacoes.length) continue;
    if (new Set(citacoes.map(({ valor }) => comparavel(campo, valor))).size > 1) {
      conflitos.push({ campo, mensagem: mensagemDoConflito(campo), valores: citacoes });
    } else campos[campo] = citacoes.find(({ natureza }) => natureza !== "inferido") ?? citacoes[0];
  }
  const especificacoes: Especificacao[] = [];
  const vistas = new Set<string>();
  for (const fonte of fontes) {
    const lista = Array.isArray(fonte.dados.especificacoes) ? fonte.dados.especificacoes : [];
    for (const item of lista) {
      const texto = typeof item === "string" ? prefixo(aparar(item), LIMITE_TRECHO) : "";
      if (!texto || vistas.has(normalizar(texto)) || especificacoes.length >= MAX_ESPECIFICACOES) continue;
      vistas.add(normalizar(texto));
      const achado = acharTexto(fonte.texto, fonte.origem.fonte === "anexo" ? fonte.origem.nome : null, texto);
      especificacoes.push({
        texto,
        natureza: achado ? (fonte.origem.fonte === "pedido" ? "declarado" : "extraido") : "inferido",
        origem: evidencia(fonte.origem, achado),
      });
    }
  }
  return comRevisao({ campos, especificacoes, conflitos }, null, empresa, segredo);
}

/* ---------- revisão ---------- */

type Conteudo = Pick<PedidoRevisavel, "campos" | "especificacoes" | "conflitos">;

/**
 * HMAC-SHA256, com o segredo do servidor, do conteúdo normalizado: empresa, valor, unidade e natureza de cada campo,
 * conflitos e especificações. A origem não entra: o mesmo pedido lido de texto, CSV ou PDF e confirmado dá a mesma
 * revisão. A empresa entra: a revisão de uma empresa não confere em outra. Sem o segredo, o cliente não consegue
 * fabricar uma revisão que o servidor aceite.
 */
export function idDaRevisao(conteudo: Conteudo, empresa: string, segredo: string): string {
  const resumo = (v: ValorDoPedido) => [v.valor, v.unidade, v.natureza];
  const canonico = [
    "traco-pedido-1",
    empresa.toLowerCase(),
    CAMPOS_DO_PEDIDO.map((campo) => [campo, conteudo.campos[campo] ? resumo(conteudo.campos[campo]) : null]),
    [...conteudo.conflitos].sort((a, b) => a.campo.localeCompare(b.campo))
      .map(({ campo, valores }) => [campo, valores.map((v) => JSON.stringify(resumo(v))).sort()]),
    conteudo.especificacoes.map(({ texto, natureza }) => JSON.stringify([texto, natureza])).sort(),
  ];
  return createHmac("sha256", segredo).update(JSON.stringify(canonico)).digest("hex");
}

function comRevisao(conteudo: Conteudo, anterior: string | null, empresa: string, segredo: string): PedidoRevisavel {
  const emConflito = new Set(conteudo.conflitos.map(({ campo }) => campo));
  return {
    revisao_id: idDaRevisao(conteudo, empresa, segredo),
    revisao_anterior: anterior,
    campos: conteudo.campos,
    especificacoes: conteudo.especificacoes,
    conflitos: conteudo.conflitos,
    lacunas: CAMPOS_DO_PEDIDO.filter((campo) => conteudo.campos[campo] === null && !emConflito.has(campo)),
  };
}

/* ---------- leitura da revisão enviada pelo cliente ---------- */

type Loc = (string | number)[];
const invalida = (loc: Loc, mensagem: string, entrada: unknown): never => {
  throw new RevisaoInvalida(loc, mensagem, entrada);
};

function textoOpcional(valor: unknown, limite: number, loc: Loc): string | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor !== "string") return invalida(loc, "deve ser texto", valor);
  return prefixo(valor, limite);
}

function inteiroOpcional(valor: unknown, maximo: number, loc: Loc): number | undefined {
  if (valor === undefined || valor === null) return undefined;
  return Number.isInteger(valor) && (valor as number) >= 1 && (valor as number) <= maximo
    ? valor as number : invalida(loc, `deve ser um inteiro entre 1 e ${maximo}`, valor);
}

function lerEvidencia(bruto: unknown, loc: Loc): Evidencia {
  if (!ehObjeto(bruto)) return invalida(loc, "origem deve ser um objeto", bruto);
  const trecho = textoOpcional(bruto.trecho, LIMITE_TRECHO, [...loc, "trecho"]);
  if (bruto.fonte === "usuario") return { fonte: "usuario" };
  if (bruto.fonte === "pedido") return trecho === undefined ? { fonte: "pedido" } : { fonte: "pedido", trecho };
  if (bruto.fonte !== "anexo") return invalida([...loc, "fonte"], "fonte deve ser pedido, anexo ou usuario", bruto.fonte);
  const anexo = inteiroOpcional(bruto.anexo, 3, [...loc, "anexo"]) ?? invalida([...loc, "anexo"], "obrigatório", bruto.anexo);
  const nome = textoOpcional(bruto.nome, 120, [...loc, "nome"]) ?? invalida([...loc, "nome"], "obrigatório", bruto.nome);
  const pagina = inteiroOpcional(bruto.pagina, 100_000, [...loc, "pagina"]);
  const linha = inteiroOpcional(bruto.linha, 1_000_000, [...loc, "linha"]);
  const aba = textoOpcional(bruto.aba, LIMITE_TRECHO, [...loc, "aba"]);
  return {
    fonte: "anexo", anexo, nome,
    ...(pagina !== undefined ? { pagina } : {}), ...(aba !== undefined ? { aba } : {}),
    ...(linha !== undefined ? { linha } : {}), ...(trecho !== undefined ? { trecho } : {}),
  };
}

function lerNatureza(valor: unknown, loc: Loc): Natureza {
  return (NATUREZAS as readonly unknown[]).includes(valor) ? valor as Natureza
    : invalida(loc, `natureza deve ser ${NATUREZAS.join(", ")}`, valor);
}

/** Valor enviado pelo cliente, renormalizado pelo servidor a partir de `valor` e `unidade`. */
function lerValorEnviado(campo: CampoDoPedido, bruto: unknown, loc: Loc): ValorDoPedido {
  if (!ehObjeto(bruto)) return invalida(loc, "deve ser um objeto ou null", bruto);
  const lido = lerValorDoCampo(campo, bruto.valor, bruto.unidade)
    ?? invalida([...loc, "valor"], `valor inválido para ${campo}`, bruto.valor);
  return {
    valor_original: textoOpcional(bruto.valor_original, LIMITE_ORIGINAL, [...loc, "valor_original"]) ?? lido.valor_original,
    unidade_original: textoOpcional(bruto.unidade_original, 20, [...loc, "unidade_original"]) ?? null,
    valor: lido.valor,
    unidade: lido.unidade,
    natureza: lerNatureza(bruto.natureza, [...loc, "natureza"]),
    origem: lerEvidencia(bruto.origem, [...loc, "origem"]),
  };
}

const ehCampo = (valor: unknown): valor is CampoDoPedido => (CAMPOS_DO_PEDIDO as readonly unknown[]).includes(valor);

function lerLista(bruto: unknown, maximo: number, loc: Loc): unknown[] {
  if (bruto === undefined) return [];
  if (!Array.isArray(bruto)) return invalida(loc, "deve ser uma lista", bruto);
  return bruto.length <= maximo ? bruto : invalida(loc, `no máximo ${maximo} itens`, bruto);
}

/** Lê a revisão enviada e confere o `revisao_id` contra o conteúdo e a empresa ativa. */
export function lerRevisao(bruto: unknown, empresa: string, segredo: string): PedidoRevisavel {
  const loc: Loc = ["body", "revisao"];
  if (!ehObjeto(bruto)) return invalida(loc, "deve ser um objeto", bruto);
  const id = typeof bruto.revisao_id === "string" && REVISAO.test(bruto.revisao_id)
    ? bruto.revisao_id : invalida([...loc, "revisao_id"], "revisao_id inválido", bruto.revisao_id);
  const anterior = bruto.revisao_anterior === null || bruto.revisao_anterior === undefined ? null
    : typeof bruto.revisao_anterior === "string" && REVISAO.test(bruto.revisao_anterior)
      ? bruto.revisao_anterior : invalida([...loc, "revisao_anterior"], "revisao_anterior inválido", bruto.revisao_anterior);
  if (!ehObjeto(bruto.campos)) return invalida([...loc, "campos"], "deve ser um objeto", bruto.campos);
  for (const campo of Object.keys(bruto.campos)) if (!ehCampo(campo)) invalida([...loc, "campos", campo], "campo desconhecido", campo);
  const enviados = bruto.campos;
  const campos = Object.fromEntries(CAMPOS_DO_PEDIDO.map((campo) => [campo,
    enviados[campo] === null || enviados[campo] === undefined ? null : lerValorEnviado(campo, enviados[campo], [...loc, "campos", campo])]),
  ) as PedidoRevisavel["campos"];
  const especificacoes = lerLista(bruto.especificacoes, MAX_ESPECIFICACOES, [...loc, "especificacoes"]).map((item, i): Especificacao => {
    const l = [...loc, "especificacoes", i];
    if (!ehObjeto(item)) return invalida(l, "deve ser um objeto", item);
    const texto = typeof item.texto === "string" && aparar(item.texto) ? prefixo(aparar(item.texto), LIMITE_TRECHO)
      : invalida([...l, "texto"], "texto obrigatório", item.texto);
    return { texto, natureza: lerNatureza(item.natureza, [...l, "natureza"]), origem: lerEvidencia(item.origem, [...l, "origem"]) };
  });
  const conflitos = lerLista(bruto.conflitos, CAMPOS_DO_PEDIDO.length, [...loc, "conflitos"]).map((item, i): ConflitoDoPedido => {
    const l = [...loc, "conflitos", i];
    if (!ehObjeto(item) || !ehCampo(item.campo)) return invalida([...l, "campo"], "campo desconhecido", ehObjeto(item) ? item.campo : item);
    const campo = item.campo;
    if (campos[campo] !== null) invalida([...l, "campo"], "campo com valor não pode estar em conflito", campo);
    const valores = lerLista(item.valores, 10, [...l, "valores"]).map((v, j) => lerValorEnviado(campo, v, [...l, "valores", j]));
    return { campo, mensagem: mensagemDoConflito(campo), valores };
  });
  if (new Set(conflitos.map(({ campo }) => campo)).size !== conflitos.length) invalida([...loc, "conflitos"], "campo repetido", bruto.conflitos);
  const pedido = comRevisao({ campos, especificacoes, conflitos }, anterior, empresa, segredo);
  if (!timingSafeEqual(Buffer.from(pedido.revisao_id, "hex"), Buffer.from(id, "hex"))) {
    invalida([...loc, "revisao_id"], "A revisão não confere com revisao_id nesta empresa. Envie a revisão como o servidor a devolveu.", id);
  }
  return pedido;
}

/**
 * O servidor não guarda o pedido nesta etapa, então não tem como reconferir no anexo o que o cliente reenvia:
 * `extraido` vira `declarado` (informado pelo usuário) e origem em anexo vira `usuario`. As demais naturezas são
 * afirmações do próprio usuário ou mais fracas que a verdade e ficam. Conflitos abertos ficam como vieram: são perguntas,
 * não entram em cálculo.
 */
function semEvidenciaDeAnexo<T extends { natureza: Natureza; origem: Evidencia }>(item: T): T {
  if (item.natureza !== "extraido" && item.origem.fonte !== "anexo") return item;
  return { ...item, natureza: item.natureza === "extraido" ? "declarado" : item.natureza, origem: { fonte: "usuario" } };
}

export type Correcoes = Partial<Record<CampoDoPedido, { valor: unknown; unidade?: unknown } | null>>;

function lerCorrecoes(bruto: unknown): [CampoDoPedido, { valor: unknown; unidade?: unknown } | null][] {
  if (bruto === undefined || bruto === null) return [];
  if (!ehObjeto(bruto)) return invalida(["body", "correcoes"], "deve ser um objeto", bruto);
  return Object.entries(bruto).map(([campo, correcao]) => {
    if (!ehCampo(campo)) return invalida(["body", "correcoes", campo], "campo desconhecido", campo);
    if (correcao !== null && !ehObjeto(correcao)) return invalida(["body", "correcoes", campo], "deve ser um objeto ou null", correcao);
    return [campo, correcao as { valor: unknown; unidade?: unknown } | null];
  });
}

/**
 * Nova revisão: revalida a anterior, aplica só os campos corrigidos (marcados `confirmado`, origem `usuario`), resolve o
 * conflito desses campos e lista os resultados que dependiam de um valor que mudou. `null` numa correção apaga o campo,
 * que volta a ser lacuna. Mesma entrada, mesma revisão; sem mudança, devolve a anterior.
 */
export function revisar(
  revisao: unknown, correcoes: unknown, especificacoes: unknown, empresa: string, segredo: string,
  pedidoGravado?: PedidoRevisavel,
): { pedido: PedidoRevisavel; invalidados: Resultado[] } {
  const anterior = pedidoGravado ?? lerRevisao(revisao, empresa, segredo);
  const aplicar = lerCorrecoes(correcoes);
  const campos = Object.fromEntries(CAMPOS_DO_PEDIDO.map((campo) => {
    const valor = anterior.campos[campo];
    return [campo, valor && (pedidoGravado ? valor : semEvidenciaDeAnexo(valor))];
  })) as PedidoRevisavel["campos"];
  let conflitos = anterior.conflitos;
  let lista = pedidoGravado ? anterior.especificacoes : anterior.especificacoes.map(semEvidenciaDeAnexo);
  const invalidos = new Set<Resultado>();
  for (const [campo, correcao] of aplicar) {
    const antes = campos[campo];
    let novo: ValorDoPedido | null = null;
    if (correcao) {
      const lido = lerValorDoCampo(campo, correcao.valor, correcao.unidade)
        ?? invalida(["body", "correcoes", campo, "valor"], `valor inválido para ${campo}`, correcao.valor);
      novo = { ...lido, natureza: "confirmado", origem: { fonte: "usuario" } };
    }
    if ((antes?.valor ?? null) !== (novo?.valor ?? null)) for (const r of DEPENDENTES[campo]) invalidos.add(r);
    campos[campo] = novo;
    conflitos = conflitos.filter((conflito) => conflito.campo !== campo);
  }
  if (especificacoes !== undefined && especificacoes !== null) {
    const textos = lerLista(especificacoes, MAX_ESPECIFICACOES, ["body", "especificacoes"]).map((item, i) => (
      typeof item === "string" && aparar(item) ? prefixo(aparar(item), LIMITE_TRECHO) : invalida(["body", "especificacoes", i], "texto obrigatório", item)
    ));
    lista = [...new Map(textos.map((texto) => [normalizar(texto), texto])).values()]
      .map((texto) => ({ texto, natureza: "confirmado" as const, origem: { fonte: "usuario" as const } }));
  }
  const pedido = comRevisao({ campos, especificacoes: lista, conflitos }, anterior.revisao_id, empresa, segredo);
  if (pedido.revisao_id === anterior.revisao_id) return { pedido: { ...pedido, revisao_anterior: anterior.revisao_anterior }, invalidados: [] };
  return { pedido, invalidados: RESULTADOS.filter((r) => invalidos.has(r)) };
}
