import {
  erro, faltando, lerBooleano, lerDecimal, lerInteiro, lerLista, lerLiteral, lerTexto,
  type Falha, type Loc, type RegrasDecimal, type RegrasTexto, type Resultado,
} from "../../../../infra/http/pydantic";
import { UUID, VERSAO_DO_RASCUNHO } from "./revisoes.schema";
import {
  aparaPydantic, ESTATISTICAS, STATUS_ORCAMENTO, type ItemEdicao, type ItemManual, type ItemNovo,
  type OrcamentoEdicao, type OrcamentoNovo, type ReferenciaComumNova, type ReferenciaNova,
} from "../../domain/orcamento";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

type Leitor = (input: unknown) => Resultado<unknown>;
type Campo = { nome: string; ler: Leitor; obrigatorio?: boolean; anulavel?: boolean; padrao?: () => unknown };

const MODELO_ESPERADO: Falha = {
  type: "model_attributes_type",
  msg: "Input should be a valid dictionary or object to extract fields from",
};

const registro = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

type RegrasString = RegrasTexto & { aparar?: boolean };

const texto = ({ aparar, ...regras }: RegrasString): Leitor => (input) =>
  lerTexto(aparar && typeof input === "string" ? aparaPydantic(input) : input, regras);

const decimal = (regras: RegrasDecimal): Leitor => (input) => lerDecimal(input, regras);
const literal = (valores: readonly string[]): Leitor => (input) => lerLiteral(input, valores);
const inteiro = (regras: { gt?: number; ge?: number; le?: number }): Leitor => (input) => lerInteiro(input, regras);

const TEXTO_OBRIGATORIO = (maxLength: number): RegrasString => ({ aparar: true, minLength: 1, maxLength });
const UNIDADE: RegrasString = { aparar: true, maxLength: 20 };
const QUANTIDADE: RegrasDecimal = { ge: 0, maxDigits: 16, decimalPlaces: 4 };

function lerModelo(
  input: unknown, loc: Loc, campos: Campo[], falhas: object[],
): Record<string, unknown> | undefined {
  if (!registro(input)) {
    falhas.push(erro(loc, input, MODELO_ESPERADO));
    return undefined;
  }
  const valores: Record<string, unknown> = {};
  for (const { nome, ler, obrigatorio, anulavel, padrao } of campos) {
    const caminho = [...loc, nome];
    if (!Object.hasOwn(input, nome)) {
      if (obrigatorio) falhas.push(faltando(caminho, input));
      else if (padrao) valores[nome] = padrao();
      continue;
    }
    const valor = input[nome];
    if (valor === null && anulavel) {
      valores[nome] = null;
      continue;
    }
    const lido = ler(valor);
    if (lido.ok) valores[nome] = lido.value;
    else falhas.push(erro(caminho, valor, lido));
  }
  return valores;
}

function lerItens<T>(
  input: unknown, loc: Loc, regras: { minLength?: number; maxLength?: number }, falhas: object[],
  lerItem: (item: unknown, loc: Loc) => T | undefined,
): T[] | undefined {
  const lista = lerLista(input, regras);
  if (!lista.ok) {
    falhas.push(erro(loc, input, lista));
    return undefined;
  }
  const antes = falhas.length;
  const itens = lista.value.map((item, indice) => lerItem(item, [...loc, indice]));
  return falhas.length === antes ? itens as T[] : undefined;
}

function resultado<T>(falhas: object[], valor: T | undefined): Leitura<T> {
  return falhas.length || valor === undefined ? { ok: false, detail: falhas } : { ok: true, valor };
}

function corpo<T>(input: unknown, ler: (input: unknown, falhas: object[]) => T | undefined): Leitura<T> {
  const falhas: object[] = [];
  if (input === undefined) return { ok: false, detail: [faltando(["body"])] };
  return resultado(falhas, ler(input, falhas));
}

const camposDoItemNovo = (): Campo[] => [
  { nome: "descricao", ler: texto(TEXTO_OBRIGATORIO(255)), obrigatorio: true },
  { nome: "unidade", ler: texto(UNIDADE), obrigatorio: true },
  { nome: "quantidade", ler: decimal(QUANTIDADE), obrigatorio: true },
  { nome: "custo_unitario", ler: decimal(QUANTIDADE), anulavel: true, padrao: () => null },
  { nome: "estatistica_quantidade", ler: literal(ESTATISTICAS), obrigatorio: true },
  { nome: "estatistica_custo", ler: literal(ESTATISTICAS), anulavel: true, padrao: () => null },
  { nome: "ajustado", ler: lerBooleano, padrao: () => false },
  { nome: "n_obras", ler: inteiro({ ge: 0, le: 10_000 }), obrigatorio: true },
];

function lerItemNovo(input: unknown, loc: Loc, falhas: object[]): ItemNovo | undefined {
  const antes = falhas.length;
  const valores = lerModelo(input, loc, camposDoItemNovo(), falhas);
  if (!valores) return undefined;
  const origens = Object.hasOwn(input as object, "origens")
    ? lerItens(
      (input as Record<string, unknown>).origens, [...loc, "origens"], { maxLength: 500 }, falhas,
      (valor, caminho) => {
        const lido = lerInteiro(valor);
        if (lido.ok) return lido.value;
        falhas.push(erro(caminho, valor, lido));
        return undefined;
      })
    : [];
  return falhas.length === antes ? { ...valores, origens } as unknown as ItemNovo : undefined;
}

function lerReferencia(input: unknown, loc: Loc, falhas: object[]): ReferenciaNova | undefined {
  const antes = falhas.length;
  const valores = lerModelo(input, loc, [
    { nome: "obra_id", ler: inteiro({ gt: 0, le: 2_147_483_647 }), obrigatorio: true },
    { nome: "similaridade", ler: decimal({ ge: 0, le: 100 }), obrigatorio: true },
  ], falhas);
  return valores && falhas.length === antes ? valores as unknown as ReferenciaNova : undefined;
}

function lerReferenciaComum(input: unknown, loc: Loc, falhas: object[]): ReferenciaComumNova | undefined {
  const antes = falhas.length;
  const valores = lerModelo(input, loc, [
    { nome: "modelo_versao_id", ler: inteiro({ gt: 0, le: Number.MAX_SAFE_INTEGER }), obrigatorio: true },
    { nome: "similaridade", ler: decimal({ ge: 0, le: 100 }), obrigatorio: true },
  ], falhas);
  return valores && falhas.length === antes ? valores as unknown as ReferenciaComumNova : undefined;
}

export function lerOrcamentoNovo(input: unknown): Leitura<OrcamentoNovo> {
  return corpo(input, (entrada, falhas) => {
    const loc: Loc = ["body"];
    const valores = lerModelo(entrada, loc, [
      { nome: "titulo", ler: texto(TEXTO_OBRIGATORIO(200)), obrigatorio: true },
      { nome: "pedido_texto", ler: texto({ maxLength: 20_000 }), obrigatorio: true },
      { nome: "pedido_md", ler: texto({ maxLength: 20_000 }), anulavel: true, padrao: () => null },
      { nome: "pedido_registro_id", ler: texto({ pattern: VERSAO_DO_RASCUNHO }) },
      { nome: "geracao_id", ler: texto({ pattern: VERSAO_DO_RASCUNHO }) },
      { nome: "chave_idempotencia", ler: (valor) => {
        const lido = lerTexto(valor, { pattern: UUID });
        return lido.ok ? { ok: true, value: lido.value.toLowerCase() } : lido;
      } },
    ], falhas);
    if (!valores) return undefined;
    const bruto = entrada as Record<string, unknown>;
    const referencias = Object.hasOwn(bruto, "referencias")
      ? lerItens(bruto.referencias, [...loc, "referencias"], { maxLength: 50 }, falhas,
        (item, caminho) => lerReferencia(item, caminho, falhas))
      : [];
    const comuns = Object.hasOwn(bruto, "referencias_comuns")
      ? lerItens(bruto.referencias_comuns, [...loc, "referencias_comuns"], { maxLength: 50 }, falhas,
        (item, caminho) => lerReferenciaComum(item, caminho, falhas))
      : [];
    if (valores.geracao_id && !valores.pedido_registro_id) falhas.push(faltando([...loc, "pedido_registro_id"], entrada));
    if (Object.hasOwn(bruto, "itens")) {
      const itens = lerItens(bruto.itens, [...loc, "itens"], { minLength: valores.pedido_registro_id ? 0 : 1, maxLength: 5_000 }, falhas,
        (item, caminho) => lerItemNovo(item, caminho, falhas));
      return falhas.length || !itens ? undefined
        : { ...valores, referencias, referencias_comuns: comuns, itens } as unknown as OrcamentoNovo;
    }
    falhas.push(faltando([...loc, "itens"], entrada));
    return undefined;
  });
}

function edicao<T>(input: unknown, campos: Campo[]): Leitura<T> {
  return corpo(input, (entrada, falhas) => {
    const valores = lerModelo(entrada, ["body"], campos.map((campo) => ({ ...campo, anulavel: true })), falhas);
    return valores as T | undefined;
  });
}

export const lerOrcamentoEdicao = (input: unknown) => edicao<OrcamentoEdicao>(input, [
  { nome: "titulo", ler: texto(TEXTO_OBRIGATORIO(200)) },
  { nome: "pedido_texto", ler: texto({ maxLength: 20_000 }) },
  { nome: "observacao", ler: texto({ maxLength: 5_000 }) },
  { nome: "status", ler: literal(STATUS_ORCAMENTO) },
]);

export const lerItemEdicao = (input: unknown) => edicao<ItemEdicao>(input, [
  { nome: "descricao", ler: texto(TEXTO_OBRIGATORIO(255)) },
  { nome: "unidade", ler: texto(UNIDADE) },
  { nome: "quantidade", ler: decimal(QUANTIDADE) },
  { nome: "custo_unitario", ler: decimal(QUANTIDADE) },
  { nome: "justificativa", ler: texto({ maxLength: 2_000 }) },
]);

export function lerItemManual(input: unknown): Leitura<ItemManual> {
  return corpo(input, (entrada, falhas) => {
    const valores = lerModelo(entrada, ["body"], [
      { nome: "descricao", ler: texto(TEXTO_OBRIGATORIO(255)), obrigatorio: true },
      { nome: "unidade", ler: texto(UNIDADE), obrigatorio: true },
      { nome: "quantidade", ler: decimal(QUANTIDADE), obrigatorio: true },
      { nome: "custo_unitario", ler: decimal(QUANTIDADE), anulavel: true, padrao: () => null },
    ], falhas);
    return valores as unknown as ItemManual | undefined;
  });
}
