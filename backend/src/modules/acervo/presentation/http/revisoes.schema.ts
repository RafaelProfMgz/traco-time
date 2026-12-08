import {
  erro, faltando, lerBooleano, lerDecimal, lerInteiro, lerLista, lerLiteral, lerTexto, lerValor,
  type Falha, type Loc, type Resultado,
} from "../../../../infra/http/pydantic";
import type { PedidoDeRevisao } from "../../application/revisoes.service";
import { dataValida } from "../../domain/composicao";
import { fixo } from "../../domain/decimal-exato";
import { aparaPython } from "../../domain/orcamento";
import { ESTADOS_REVISAO, MAXIMO_SERVICOS, type ServicoEmitido } from "../../domain/revisao";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

export const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const VERSAO_DO_RASCUNHO = /^[0-9a-f]{64}$/;
export const DECIMAL_TEXTO = /^\d{1,20}(\.\d{1,10})?$/;
export const MAXIMO_TEXTO_LIVRE = 20000;

const MODELO_ESPERADO: Falha = {
  type: "model_attributes_type",
  msg: "Input should be a valid dictionary or object to extract fields from",
};

const registro = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

/** Regras do serviço emitido: tipos e tamanhos do `ServicoCalculado` (E3). Campos fora da lista não são gravados. */
type Regra =
  | { tipo: "texto"; max: number; nulo?: true }
  | { tipo: "decimal"; nulo?: true }
  | { tipo: "inteiro" }
  | { tipo: "uuid" }
  | { tipo: "booleano" }
  | { tipo: "data" }
  | { tipo: "objeto"; campos: Record<string, Regra>; nulo?: true }
  | { tipo: "lista"; max: number; item: Regra };

const texto = (max: number, nulo?: true): Regra => ({ tipo: "texto", max, nulo });
const decimal = (nulo?: true): Regra => ({ tipo: "decimal", nulo });
const lista = (max: number, item: Regra): Regra => ({ tipo: "lista", max, item });
const objeto = (campos: Record<string, Regra>, nulo?: true): Regra => ({ tipo: "objeto", campos, nulo });

const SERVICO = objeto({
  codigo: { tipo: "texto", max: 60 },
  medicao: texto(40, true),
  quantidade_calculada: decimal(true),
  quantidade_adotada: decimal(true),
  unidade: texto(20, true),
  formula: texto(2000, true),
  conta: texto(2000, true),
  parametros: lista(50, objeto({ campo: texto(40), valor: decimal(), unidade: texto(20, true), natureza: texto(20) })),
  ajuste_manual: objeto({ quantidade: decimal(), justificativa: texto(500) }, true),
  origem: objeto({
    composicao_id: { tipo: "uuid" }, codigo: texto(60), descricao: texto(255), versao: { tipo: "inteiro" }, origem: texto(10),
    unidade: texto(20), vigente_desde: { tipo: "data" }, usa_custo: texto(10),
  }, true),
  custo_pela: texto(20, true),
  insumos: lista(1000, objeto({
    tipo: texto(20), codigo: texto(60), descricao: texto(255), unidade: texto(20), quantidade: decimal(),
    origens: lista(100, objeto({
      composicao: texto(60), composicao_versao: { tipo: "inteiro" }, coeficiente: decimal(), perda_pct: decimal(true),
      perda_aplicada: { tipo: "booleano" }, quantidade: decimal(),
    })),
  })),
  horas_por_especialidade: lista(100, objeto({ especialidade: texto(80, true), horas: decimal() })),
  chave_medicao: texto(64, true),
  recalculo: texto(20, true),
  pendencias: lista(500, objeto({
    tipo: texto(60), servico: texto(60), composicao: texto(60, true), item: texto(60, true), campo: texto(40, true),
    mensagem: texto(2000),
  })),
});

function lerPrimitivo(regra: Exclude<Regra, { tipo: "objeto" | "lista" }>, valor: unknown): Resultado<unknown> {
  switch (regra.tipo) {
    case "texto": return lerTexto(valor, { minLength: 1, maxLength: regra.max });
    case "decimal": return lerTexto(valor, { pattern: DECIMAL_TEXTO });
    case "uuid": return lerTexto(valor, { pattern: UUID });
    case "inteiro": return typeof valor === "number" ? lerInteiro(valor, { ge: 0 }) : { ok: false, type: "int_type", msg: "Input should be a valid integer" };
    case "booleano": return typeof valor === "boolean" ? lerBooleano(valor) : { ok: false, type: "bool_type", msg: "Input should be a valid boolean" };
    case "data": return lerValor(valor, { valido: dataValida, mensagem: "data AAAA-MM-DD" });
  }
}

function lerPela(regra: Regra, valor: unknown, loc: Loc, falhas: object[]): unknown {
  if (valor === null && (regra.tipo === "texto" || regra.tipo === "decimal" || regra.tipo === "objeto") && regra.nulo) return null;
  if (regra.tipo === "lista") {
    const lida = lerLista(valor, { maxLength: regra.max });
    if (!lida.ok) {
      falhas.push(erro(loc, valor, lida));
      return undefined;
    }
    return lida.value.map((item, indice) => lerPela(regra.item, item, [...loc, indice], falhas));
  }
  if (regra.tipo === "objeto") {
    if (!registro(valor)) {
      falhas.push(erro(loc, valor, MODELO_ESPERADO));
      return undefined;
    }
    const saida: Record<string, unknown> = {};
    for (const [nome, sub] of Object.entries(regra.campos)) {
      if (!Object.hasOwn(valor, nome)) falhas.push(faltando([...loc, nome], valor));
      else saida[nome] = lerPela(sub, valor[nome], [...loc, nome], falhas);
    }
    return saida;
  }
  const lido = lerPrimitivo(regra, valor);
  if (lido.ok) return lido.value;
  falhas.push(erro(loc, valor, lido));
  return undefined;
}

const textoLivre = (input: unknown): Resultado<string | null> => {
  const lido = lerTexto(input, { maxLength: MAXIMO_TEXTO_LIVRE });
  return lido.ok ? { ok: true, value: aparaPython(lido.value) || null } : lido;
};

const bdi = (input: unknown): Resultado<string> => {
  const lido = lerDecimal(input, { ge: 0, maxDigits: 6, decimalPlaces: 2 });
  return lido.ok ? { ok: true, value: fixo(lido.value, 2) } : lido;
};

type Campo = { nome: keyof PedidoDeRevisao; ler: (input: unknown) => Resultado<unknown>; obrigatorio?: true; padrao?: unknown };

const CAMPOS: Campo[] = [
  { nome: "chave_idempotencia", obrigatorio: true, ler: (input) => {
    const lido = lerTexto(input, { pattern: UUID });
    return lido.ok ? { ok: true, value: lido.value.toLowerCase() } : lido;
  } },
  { nome: "estado", obrigatorio: true, ler: (input) => lerLiteral(input, ESTADOS_REVISAO) },
  { nome: "escopo", ler: textoLivre, padrao: null },
  { nome: "exclusoes", ler: textoLivre, padrao: null },
  { nome: "premissas", ler: textoLivre, padrao: null },
  { nome: "bdi_pct", ler: bdi, padrao: null },
  { nome: "data_base", ler: (input) => lerValor(input, { valido: dataValida, mensagem: "data AAAA-MM-DD" }), padrao: null },
  { nome: "rascunho_versao", ler: (input) => lerTexto(input, { pattern: VERSAO_DO_RASCUNHO }), padrao: null },
];

/** Corpo de `POST /orcamentos/{id}/revisoes`, com os 422 em lista no formato do Pydantic. Campos desconhecidos são ignorados. */
export function lerPedidoDeRevisao(corpo: unknown): Leitura<PedidoDeRevisao> {
  if (!registro(corpo)) return { ok: false, detail: [corpo === undefined ? faltando(["body"]) : erro(["body"], corpo, MODELO_ESPERADO)] };
  const falhas: object[] = [];
  const valores: Record<string, unknown> = {};
  for (const { nome, ler, obrigatorio, padrao } of CAMPOS) {
    if (!Object.hasOwn(corpo, nome)) {
      if (obrigatorio) falhas.push(faltando(["body", nome], corpo));
      else valores[nome] = padrao;
      continue;
    }
    const valor = corpo[nome];
    if (valor === null && !obrigatorio) {
      valores[nome] = null;
      continue;
    }
    const lido = ler(valor);
    if (lido.ok) valores[nome] = lido.value;
    else falhas.push(erro(["body", nome], valor, lido));
  }
  valores.servicos = [];
  if (Object.hasOwn(corpo, "servicos") && corpo.servicos !== null) {
    valores.servicos = lerPela(lista(MAXIMO_SERVICOS, SERVICO), corpo.servicos, ["body", "servicos"], falhas) as ServicoEmitido[];
  }
  return falhas.length ? { ok: false, detail: falhas } : { ok: true, valor: valores as unknown as PedidoDeRevisao };
}
