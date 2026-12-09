// Layout da planilha oficial "SINAPI_Referência_AAAA_MM.xlsx" (Caixa), com todas as UFs num arquivo só:
//   ISD/ICD  insumos sem/com desoneração: A classificação, B código, C descrição, D unidade, E origem do preço,
//            uma coluna de preço por UF (sigla no cabeçalho).
//   CSD/CCD  composições sem/com desoneração: A grupo, B código (fórmula HYPERLINK(...MATCH(<código>,...)) com
//            valor em cache 0), C descrição, D unidade, um par de colunas por UF: custo e %AS.
//   Analítico  estrutura das composições: a linha da composição (tipo vazio) seguida dos itens
//            (B composição, C tipo INSUMO/COMPOSICAO, D código do item, E descrição, F unidade, G coeficiente, H situação).
// Qualquer cabeçalho, aba ou valor fora disso aborta a importação com a aba, a linha e a coluna.
import { LayoutInesperado } from "./erros";
import { VAZIA, type CelulaSinapi, type LinhaSinapi, type ValorCelula } from "./leitura";

export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type Uf = (typeof UFS)[number];
export const REGIMES = ["desonerado", "nao_desonerado"] as const;
export type Regime = (typeof REGIMES)[number];

export const ABAS: Record<Regime, { insumos: string; composicoes: string }> = {
  nao_desonerado: { insumos: "ISD", composicoes: "CSD" },
  desonerado: { insumos: "ICD", composicoes: "CCD" },
};
export const ABA_ANALITICO = "Analítico";

const LINHAS_CABECALHO_MAX = 30;
const ERROS_EXCEL = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)$/;

// Escalas das colunas: valor acima do limite inteiro aborta; casas além da escala o Postgres arredonda.
const INTEIROS = { preco: 14, coeficiente: 10, percentual: 6 } as const;
const TAMANHOS = { unidade: 20, classificacao: 120, origem: 10, grupo: 255, situacao: 40 } as const;

export interface Pedido {
  uf: Uf;
  mes: string;
  regime: Regime;
}

export interface InsumoLido {
  codigo: string;
  descricao: string;
  unidade: string | null;
  classificacao: string | null;
  origemPreco: string | null;
  preco: string | null;
  linha: number;
}

export interface ComposicaoLida {
  codigo: string;
  descricao: string;
  unidade: string | null;
  grupo: string | null;
  situacao: string | null;
  custo: string | null;
  percentualAs: string | null;
  linha: number;
}

export interface ItemLido {
  composicao: string;
  ordem: number;
  tipo: "insumo" | "composicao";
  codigo: string;
  descricao: string | null;
  unidade: string | null;
  coeficiente: string | null;
  linha: number;
}

export interface PlanilhaSinapi {
  pedido: Pedido;
  insumos: InsumoLido[];
  composicoes: ComposicaoLida[];
  itens: ItemLido[];
}

export function normalizar(valor: string): string {
  return valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function letra(indice: number): string {
  let n = indice + 1;
  let s = "";
  while (n) {
    const resto = (n - 1) % 26;
    s = String.fromCharCode(65 + resto) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const onde = (aba: string, linha: number, coluna: number) => `aba ${aba}, linha ${linha}, coluna ${letra(coluna)}`;
const celula = (linha: LinhaSinapi, coluna: number): CelulaSinapi => linha.celulas[coluna] ?? VAZIA;

function vazia(valor: ValorCelula): boolean {
  return valor === null || (typeof valor === "string" && valor.trim() === "");
}

function textoBruto(valor: ValorCelula): string | null {
  if (vazia(valor)) return null;
  if (typeof valor === "string") return valor.replace(/\s+/g, " ").trim();
  if (typeof valor === "number" && Number.isFinite(valor)) return decimalDe(valor);
  return null;
}

function texto(aba: string, linha: LinhaSinapi, coluna: number, tamanho?: number): string | null {
  const valor = celula(linha, coluna).valor;
  const t = textoBruto(valor);
  if (t === null && !vazia(valor)) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: esperado texto`);
  if (t !== null && ERROS_EXCEL.test(t)) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: erro de fórmula ${t}`);
  if (t !== null && tamanho !== undefined && t.length > tamanho) {
    throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: texto com mais de ${tamanho} caracteres`);
  }
  return t;
}

/** Número de ponto flutuante em texto decimal exato da sua forma mais curta (sem notação científica). */
export function decimalDe(n: number): string {
  const s = String(n);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sinal, inteiro, fracao = "", expoente] = m as unknown as [string, string, string, string | undefined, string];
  const digitos = inteiro + fracao;
  const ponto = inteiro.length + Number(expoente);
  if (ponto <= 0) return `${sinal}0.${"0".repeat(-ponto)}${digitos}`;
  if (ponto >= digitos.length) return sinal + digitos + "0".repeat(ponto - digitos.length);
  return `${sinal}${digitos.slice(0, ponto)}.${digitos.slice(ponto)}`;
}

/** Vazio é null (sem preço na UF); número vira texto decimal; qualquer outra coisa aborta. */
function decimal(aba: string, linha: LinhaSinapi, coluna: number, inteiros: number): string | null {
  const valor = celula(linha, coluna).valor;
  if (vazia(valor)) return null;
  if (typeof valor !== "number" || !Number.isFinite(valor)) {
    throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: esperado número ou vazio`);
  }
  if (valor < 0) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: valor negativo`);
  if (valor >= 10 ** inteiros) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: valor acima de 10^${inteiros}`);
  return decimalDe(valor);
}

function codigoDeTexto(t: string): string | null {
  if (!/^\d{1,20}$/.test(t)) return null;
  const sem = t.replace(/^0+/, "");
  return sem === "" ? null : sem;
}

/**
 * Código SINAPI da célula, sem zeros à esquerda. Na aba de composições o código está na fórmula
 * (`MATCH(<código>,`) e o valor em cache é 0; se a fórmula e o valor discordam, aborta. Vazio devolve null.
 */
export function codigo(aba: string, linha: LinhaSinapi, coluna: number): string | null {
  const { valor, formula } = celula(linha, coluna);
  const daFormula = formula ? /MATCH\(\s*(\d+)\s*[,;]/i.exec(formula)?.[1] : undefined;
  const doValor = typeof valor === "number" && Number.isInteger(valor) && valor > 0
    ? codigoDeTexto(BigInt(valor).toString())
    : typeof valor === "string" ? codigoDeTexto(valor.trim()) : null;
  if (daFormula !== undefined) {
    const c = codigoDeTexto(daFormula);
    if (!c || (doValor !== null && doValor !== c)) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: código da fórmula inválido`);
    return c;
  }
  if (vazia(valor)) return null;
  if (doValor === null) throw new LayoutInesperado(`${onde(aba, linha.n, coluna)}: código inválido`);
  return doValor;
}

interface Cabecalho {
  linha: number;
  /** Índice da linha do cabeçalho no array da aba. */
  indice: number;
}

/** Linha de títulos: a primeira, entre as do topo, com "Código" na coluna B. Confere cada título esperado. */
function cabecalho(aba: string, linhas: LinhaSinapi[], esperados: Record<number, string>): Cabecalho {
  const indice = linhas.slice(0, LINHAS_CABECALHO_MAX).findIndex((l) => {
    const t = textoBruto(celula(l, 1).valor);
    return t !== null && normalizar(t).startsWith("codigo");
  });
  const linha = linhas[indice];
  if (indice < 0 || !linha) throw new LayoutInesperado(`aba ${aba}: cabeçalho com "Código" na coluna B não encontrado`);
  for (const [coluna, prefixo] of Object.entries(esperados)) {
    const c = Number(coluna);
    const t = textoBruto(celula(linha, c).valor);
    if (t === null || !normalizar(t).startsWith(prefixo)) {
      throw new LayoutInesperado(`${onde(aba, linha.n, c)}: esperado título "${prefixo}…", encontrado "${t ?? ""}"`);
    }
  }
  return { linha: linha.n, indice };
}

/** Coluna da UF: a sigla aparece uma única vez na linha de títulos ou na de cima, a partir da primeira coluna de preço. */
function colunaDaUf(aba: string, linhas: LinhaSinapi[], cab: Cabecalho, uf: Uf, primeira: number): number {
  const achadas: number[] = [];
  for (const l of linhas.slice(Math.max(0, cab.indice - 1), cab.indice + 1)) {
    l.celulas.forEach((c, i) => {
      if (typeof c.valor === "string" && c.valor.trim().toUpperCase() === uf) achadas.push(i);
    });
  }
  if (achadas.length !== 1) {
    throw new LayoutInesperado(`aba ${aba}: coluna da UF ${uf} ${achadas.length ? "repetida" : "não encontrada"} no cabeçalho`);
  }
  const coluna = achadas[0] as number;
  if (coluna < primeira) throw new LayoutInesperado(`aba ${aba}: UF ${uf} na coluna ${letra(coluna)}, antes das colunas de preço`);
  return coluna;
}

/** Na aba de composições a UF tem duas colunas: "Custo" e "%AS", na linha de títulos ou logo abaixo. */
function conferirParDaUf(aba: string, linhas: LinhaSinapi[], cab: Cabecalho, coluna: number): void {
  const ok = linhas.slice(cab.indice, cab.indice + 2).some((l) => {
    const custo = textoBruto(celula(l, coluna).valor);
    const as = textoBruto(celula(l, coluna + 1).valor);
    return custo !== null && as !== null && normalizar(custo).startsWith("custo") && normalizar(as).replace(/\s/g, "") === "%as";
  });
  if (!ok) throw new LayoutInesperado(`aba ${aba}: colunas ${letra(coluna)} e ${letra(coluna + 1)} deveriam ser "Custo" e "%AS"`);
}

function mesDe(valor: ValorCelula): string | null {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return `${valor.getUTCFullYear()}-${String(valor.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  if (typeof valor !== "string") return null;
  const t = valor.trim();
  const mmaaaa = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (mmaaaa) return `${mmaaaa[2]}-${(mmaaaa[1] as string).padStart(2, "0")}`;
  const aaaamm = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(t);
  if (aaaamm) return `${aaaamm[1]}-${aaaamm[2]}`;
  return null;
}

/** "Mês de Referência" no topo da aba: o valor vem depois de ":" na mesma célula ou na próxima célula preenchida. */
function conferirMes(aba: string, linhas: LinhaSinapi[], cab: Cabecalho, mes: string): void {
  for (const l of linhas.slice(0, cab.indice)) {
    const i = l.celulas.findIndex((c) => typeof c.valor === "string" && normalizar(c.valor).startsWith("mes de referencia"));
    if (i < 0) continue;
    const rotulo = l.celulas[i]?.valor as string;
    const depois = rotulo.includes(":") ? rotulo.slice(rotulo.indexOf(":") + 1).trim() : "";
    const valor = depois || l.celulas.slice(i + 1).find((c) => !vazia(c.valor))?.valor || null;
    const lido = mesDe(valor);
    if (!lido) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: mês de referência ilegível`);
    if (lido !== mes) throw new LayoutInesperado(`aba ${aba}: a planilha é do mês ${lido}, não de ${mes}`);
    return;
  }
  throw new LayoutInesperado(`aba ${aba}: "Mês de Referência" não encontrado no cabeçalho`);
}

function abaObrigatoria(abas: Map<string, LinhaSinapi[]>, nome: string): LinhaSinapi[] {
  const linhas = abas.get(nome);
  if (!linhas) throw new LayoutInesperado(`aba ${nome} não encontrada na planilha`);
  return linhas;
}

function lista(codigos: Iterable<string>): string {
  const todos = [...codigos];
  return `${todos.slice(0, 5).join(", ")}${todos.length > 5 ? ` e mais ${todos.length - 5}` : ""}`;
}

function lerInsumos(aba: string, linhas: LinhaSinapi[], pedido: Pedido): InsumoLido[] {
  const cab = cabecalho(aba, linhas, { 0: "classificacao", 1: "codigo", 2: "descricao", 3: "unidade", 4: "origem" });
  conferirMes(aba, linhas, cab, pedido.mes);
  const preco = colunaDaUf(aba, linhas, cab, pedido.uf, 5);
  const vistos = new Set<string>();
  const insumos: InsumoLido[] = [];
  for (const l of linhas.slice(cab.indice + 1)) {
    const cod = codigo(aba, l, 1);
    if (cod === null) continue;
    if (vistos.has(cod)) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: insumo ${cod} repetido`);
    vistos.add(cod);
    const descricao = texto(aba, l, 2);
    if (!descricao) throw new LayoutInesperado(`${onde(aba, l.n, 2)}: insumo ${cod} sem descrição`);
    insumos.push({
      codigo: cod,
      descricao,
      unidade: texto(aba, l, 3, TAMANHOS.unidade),
      classificacao: texto(aba, l, 0, TAMANHOS.classificacao),
      origemPreco: texto(aba, l, 4, TAMANHOS.origem),
      preco: decimal(aba, l, preco, INTEIROS.preco),
      linha: l.n,
    });
  }
  if (!insumos.length) throw new LayoutInesperado(`aba ${aba}: nenhum insumo`);
  return insumos;
}

function lerComposicoes(aba: string, linhas: LinhaSinapi[], pedido: Pedido): ComposicaoLida[] {
  const cab = cabecalho(aba, linhas, { 0: "grupo", 1: "codigo", 2: "descricao", 3: "unidade" });
  conferirMes(aba, linhas, cab, pedido.mes);
  const custo = colunaDaUf(aba, linhas, cab, pedido.uf, 4);
  conferirParDaUf(aba, linhas, cab, custo);
  const vistos = new Set<string>();
  const composicoes: ComposicaoLida[] = [];
  for (const l of linhas.slice(cab.indice + 1)) {
    const cod = codigo(aba, l, 1);
    if (cod === null) continue;
    if (vistos.has(cod)) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: composição ${cod} repetida`);
    vistos.add(cod);
    const descricao = texto(aba, l, 2);
    if (!descricao) throw new LayoutInesperado(`${onde(aba, l.n, 2)}: composição ${cod} sem descrição`);
    composicoes.push({
      codigo: cod,
      descricao,
      unidade: texto(aba, l, 3, TAMANHOS.unidade),
      grupo: texto(aba, l, 0, TAMANHOS.grupo),
      situacao: null,
      custo: decimal(aba, l, custo, INTEIROS.preco),
      percentualAs: decimal(aba, l, custo + 1, INTEIROS.percentual),
      linha: l.n,
    });
  }
  if (!composicoes.length) throw new LayoutInesperado(`aba ${aba}: nenhuma composição`);
  return composicoes;
}

function lerAnalitico(linhas: LinhaSinapi[]): { situacoes: Map<string, string | null>; itens: ItemLido[] } {
  const aba = ABA_ANALITICO;
  const cab = cabecalho(aba, linhas, {
    1: "codigo", 2: "tipo", 3: "codigo", 4: "descricao", 5: "unidade", 6: "coeficiente", 7: "situacao",
  });
  const situacoes = new Map<string, string | null>();
  const itens: ItemLido[] = [];
  let atual: string | null = null;
  let ordem = 0;
  for (const l of linhas.slice(cab.indice + 1)) {
    const cod = codigo(aba, l, 1);
    if (cod === null) continue;
    const tipoBruto = texto(aba, l, 2);
    const tipo = tipoBruto === null ? null : normalizar(tipoBruto);
    if (tipo === null) {
      if (situacoes.has(cod)) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: composição ${cod} repetida`);
      situacoes.set(cod, texto(aba, l, 7, TAMANHOS.situacao));
      atual = cod;
      ordem = 0;
      continue;
    }
    if (tipo !== "insumo" && tipo !== "composicao") {
      throw new LayoutInesperado(`${onde(aba, l.n, 2)}: tipo de item "${tipoBruto}" (esperado INSUMO ou COMPOSICAO)`);
    }
    if (cod !== atual) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: item da composição ${cod} fora do bloco dela`);
    const item = codigo(aba, l, 3);
    if (item === null) throw new LayoutInesperado(`${onde(aba, l.n, 3)}: item sem código`);
    if (tipo === "composicao" && item === cod) throw new LayoutInesperado(`aba ${aba}, linha ${l.n}: composição ${cod} contém ela mesma`);
    ordem += 1;
    itens.push({
      composicao: cod,
      ordem,
      tipo,
      codigo: item,
      descricao: texto(aba, l, 4),
      unidade: texto(aba, l, 5, TAMANHOS.unidade),
      coeficiente: decimal(aba, l, 6, INTEIROS.coeficiente),
      linha: l.n,
    });
  }
  return { situacoes, itens };
}

/** Confere o layout e extrai a UF, o mês e o regime pedidos. Nada é presumido: o que falta fica null ou aborta. */
export function interpretar(abas: Map<string, LinhaSinapi[]>, pedido: Pedido): PlanilhaSinapi {
  const nomes = ABAS[pedido.regime];
  const insumos = lerInsumos(nomes.insumos, abaObrigatoria(abas, nomes.insumos), pedido);
  const composicoes = lerComposicoes(nomes.composicoes, abaObrigatoria(abas, nomes.composicoes), pedido);
  const { situacoes, itens } = lerAnalitico(abaObrigatoria(abas, ABA_ANALITICO));

  const codigosInsumo = new Set(insumos.map((i) => i.codigo));
  const codigosComposicao = new Set(composicoes.map((c) => c.codigo));
  const semComposicao = [...situacoes.keys()].filter((c) => !codigosComposicao.has(c));
  if (semComposicao.length) {
    throw new LayoutInesperado(`aba ${ABA_ANALITICO}: composições fora da aba ${nomes.composicoes}: ${lista(semComposicao)}`);
  }
  // Insumo "criado sem preço" (relatório de Manutenções da Caixa) entra nas composições do Analítico, mas não nas abas
  // de preço. Vira insumo com descrição e unidade do Analítico, linha do Analítico, e preço, origem e classificação null.
  for (const i of itens) {
    if (i.tipo !== "insumo" || codigosInsumo.has(i.codigo)) continue;
    if (!i.descricao) throw new LayoutInesperado(`${onde(ABA_ANALITICO, i.linha, 4)}: insumo ${i.codigo} sem descrição`);
    codigosInsumo.add(i.codigo);
    insumos.push({
      codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, classificacao: null, origemPreco: null, preco: null, linha: i.linha,
    });
  }
  const filhasAusentes = new Set(itens.filter((i) => i.tipo === "composicao" && !codigosComposicao.has(i.codigo)).map((i) => i.codigo));
  if (filhasAusentes.size) {
    throw new LayoutInesperado(`aba ${ABA_ANALITICO}: composições filhas fora da aba ${nomes.composicoes}: ${lista(filhasAusentes)}`);
  }
  for (const c of composicoes) c.situacao = situacoes.get(c.codigo) ?? null;
  return { pedido, insumos, composicoes, itens };
}
