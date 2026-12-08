import {
  erro, faltando, lerBooleano, lerDecimal, lerLista, lerLiteral, lerTexto, lerValor, serializavel,
  type Loc, type Resultado,
} from "../../../../infra/http/pydantic";
import { fixo } from "../../domain/decimal-exato";
import {
  CODIGO_COMPOSICAO, dataValida, falhaDeValor, MAXIMO_ITENS, TIPOS_ITEM_COMPOSICAO, USOS_CUSTO,
  type ItemComposicao, type NovaComposicao,
} from "../../domain/composicao";
import { aparaPydantic } from "../../domain/orcamento";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

type Leitor = (input: unknown) => Resultado<unknown>;
type Campo = { nome: string; ler: Leitor; obrigatorio?: boolean; anulavel?: boolean; padrao?: unknown };

const registro = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

const texto = (maxLength: number, pattern?: RegExp): Leitor => (input) =>
  lerTexto(typeof input === "string" ? aparaPydantic(input) : input, { minLength: 1, maxLength, pattern });
const decimal = (maxDigits: number, casas: number): Leitor => (input) => {
  const lido = lerDecimal(input, { ge: 0, maxDigits, decimalPlaces: casas });
  return lido.ok ? { ok: true, value: fixo(lido.value, casas) } : lido;
};
const literal = (valores: readonly string[]): Leitor => (input) => lerLiteral(input, valores);
const data: Leitor = (input) => lerValor(input, { valido: dataValida, mensagem: "data AAAA-MM-DD" });

const CAMPOS_ITEM: Campo[] = [
  { nome: "tipo", ler: literal(TIPOS_ITEM_COMPOSICAO), obrigatorio: true },
  { nome: "codigo", ler: texto(60), obrigatorio: true },
  { nome: "descricao", ler: texto(255), obrigatorio: true },
  { nome: "unidade", ler: texto(20), obrigatorio: true },
  { nome: "coeficiente", ler: decimal(20, 10), obrigatorio: true },
  { nome: "especialidade", ler: texto(80), anulavel: true, padrao: null },
  { nome: "perda_pct", ler: decimal(7, 4), anulavel: true, padrao: null },
  { nome: "perda_inclusa_no_coeficiente", ler: lerBooleano, padrao: false },
  { nome: "composicao_filha_codigo", ler: texto(60, CODIGO_COMPOSICAO), anulavel: true, padrao: null },
];

const camposDaComposicao = (comFonte: boolean): Campo[] => [
  { nome: "codigo", ler: texto(60, CODIGO_COMPOSICAO), obrigatorio: true },
  { nome: "descricao", ler: texto(255), obrigatorio: true },
  { nome: "unidade", ler: texto(20), obrigatorio: true },
  { nome: "vigente_desde", ler: data, obrigatorio: true },
  { nome: "usa_custo", ler: literal(USOS_CUSTO), obrigatorio: true },
  ...(comFonte ? [{ nome: "fonte", ler: texto(2000), obrigatorio: true }] : []),
];

/** Lê os campos do objeto e recusa os desconhecidos (um nome errado não pode virar campo ausente em silêncio). */
function lerObjeto(input: unknown, loc: Loc, campos: Campo[], extras: string[], falhas: object[]) {
  if (!registro(input)) {
    falhas.push(erro(loc, input, {
      type: "model_attributes_type", msg: "Input should be a valid dictionary or object to extract fields from",
    }));
    return undefined;
  }
  const valores: Record<string, unknown> = {};
  for (const { nome, ler, obrigatorio, anulavel, padrao } of campos) {
    if (!Object.hasOwn(input, nome)) {
      if (obrigatorio) falhas.push(faltando([...loc, nome], input));
      else valores[nome] = padrao;
      continue;
    }
    const valor = input[nome];
    if (valor === null && anulavel) {
      valores[nome] = null;
      continue;
    }
    const lido = ler(valor);
    if (lido.ok) valores[nome] = lido.value;
    else falhas.push(erro([...loc, nome], valor, lido));
  }
  const conhecidos = new Set([...campos.map((c) => c.nome), ...extras]);
  for (const chave of Object.keys(input)) {
    if (!conhecidos.has(chave)) {
      falhas.push({ type: "extra_forbidden", loc: [...loc, chave], msg: "Extra inputs are not permitted", input: serializavel(input[chave]) });
    }
  }
  return valores;
}

function lerItem(input: unknown, loc: Loc, falhas: object[]): ItemComposicao | undefined {
  const antes = falhas.length;
  const item = lerObjeto(input, loc, CAMPOS_ITEM, [], falhas) as ItemComposicao | undefined;
  if (!item) return undefined;
  const bruto = input as Record<string, unknown>;
  if (item.especialidade !== null && item.especialidade !== undefined && item.tipo && item.tipo !== "mao_de_obra") {
    falhas.push(falhaDeValor([...loc, "especialidade"], bruto.especialidade, "especialidade só vale para item de mão de obra"));
  }
  if (item.composicao_filha_codigo && item.tipo && item.tipo !== "servico") {
    falhas.push(falhaDeValor([...loc, "composicao_filha_codigo"], bruto.composicao_filha_codigo,
      "composição filha só vale para item do tipo servico"));
  }
  return falhas.length === antes ? item : undefined;
}

/**
 * Valida a versão nova (corpo do POST ou JSON da curadoria) e devolve todos os problemas no formato do 422.
 * `comFonte`: a curadoria do catálogo comum exige `fonte`; a empresa não a envia.
 */
export function lerNovaComposicao(input: unknown, { comFonte = false, loc = ["body"] as Loc } = {}): Leitura<NovaComposicao> {
  if (input === undefined) return { ok: false, detail: [faltando(loc)] };
  const falhas: object[] = [];
  const valores = lerObjeto(input, loc, camposDaComposicao(comFonte), ["itens"], falhas);
  let itens: (ItemComposicao | undefined)[] = [];
  if (valores) {
    const bruto = (input as Record<string, unknown>).itens;
    if (!Object.hasOwn(input as object, "itens")) falhas.push(faltando([...loc, "itens"], input));
    else {
      const lista = lerLista(bruto, { minLength: 1, maxLength: MAXIMO_ITENS });
      if (!lista.ok) falhas.push(erro([...loc, "itens"], bruto, lista));
      else itens = lista.value.map((item, indice) => lerItem(item, [...loc, "itens", indice], falhas));
    }
  }
  if (falhas.length || !valores) return { ok: false, detail: falhas };
  return { ok: true, valor: { ...valores, itens } as NovaComposicao };
}
