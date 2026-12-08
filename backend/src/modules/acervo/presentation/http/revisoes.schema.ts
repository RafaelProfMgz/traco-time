import {
  erro, faltando, lerDecimal, lerLiteral, lerTexto, lerValor, type Falha, type Resultado,
} from "../../../../infra/http/pydantic";
import type { PedidoDeRevisao } from "../../application/revisoes.service";
import { dataValida } from "../../domain/composicao";
import { fixo } from "../../domain/decimal-exato";
import { aparaPython } from "../../domain/orcamento";
import { ESTADOS_REVISAO } from "../../domain/revisao";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

export const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const VERSAO_DO_RASCUNHO = /^[0-9a-f]{64}$/;
export const MAXIMO_TEXTO_LIVRE = 20000;

const MODELO_ESPERADO: Falha = {
  type: "model_attributes_type",
  msg: "Input should be a valid dictionary or object to extract fields from",
};

const registro = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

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

/**
 * Corpo de `POST /orcamentos/{id}/revisoes`, com os 422 em lista no formato do Pydantic. Campos desconhecidos são ignorados,
 * e `servicos` (obsoleto) também: os serviços da revisão vêm do cálculo vinculado ao orçamento.
 */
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
  return falhas.length ? { ok: false, detail: falhas } : { ok: true, valor: valores as unknown as PedidoDeRevisao };
}
