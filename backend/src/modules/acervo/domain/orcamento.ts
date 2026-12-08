import { ErroAcesso } from "../../empresa/domain/acesso";
import { decimaisIguais } from "./decimal";
import {
  arredondarSignificativos, escaladoParaTexto, fixo, lerDecimalExato, multiplicar, quantizar, somar, type DecimalExato,
} from "./decimal-exato";

export const STATUS_ORCAMENTO = ["rascunho", "validado", "enviado", "aprovado", "recusado"] as const;
export const ESTATISTICAS = ["media", "mediana", "moda"] as const;
export type StatusOrcamento = typeof STATUS_ORCAMENTO[number];
export type Estatistica = typeof ESTATISTICAS[number];

export interface ItemNovo {
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
  estatistica_quantidade: Estatistica;
  estatistica_custo: Estatistica | null;
  ajustado: boolean;
  n_obras: number;
  origens: number[];
}

export interface ReferenciaNova {
  obra_id: number;
  similaridade: string;
}

/** Versão do catálogo comum citada pelo orçamento (id de `GET /catalogo/modelos`). */
export interface ReferenciaComumNova {
  modelo_versao_id: number;
  similaridade: string;
}

export interface OrcamentoNovo {
  titulo: string;
  pedido_texto: string;
  pedido_md: string | null;
  referencias: ReferenciaNova[];
  referencias_comuns: ReferenciaComumNova[];
  itens: ItemNovo[];
  pedido_registro_id?: string;
  geracao_id?: string;
  chave_idempotencia?: string;
}

/** Só as chaves enviadas no corpo existem; `null` enviado é diferente de ausente. */
export interface OrcamentoEdicao {
  titulo?: string | null;
  pedido_texto?: string | null;
  observacao?: string | null;
  status?: StatusOrcamento | null;
}

export interface ItemEdicao {
  descricao?: string | null;
  unidade?: string | null;
  quantidade?: string | null;
  custo_unitario?: string | null;
  justificativa?: string | null;
}

export interface ItemManual {
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
}

export interface OrcamentoAtual {
  titulo: string;
  pedido_texto: string | null;
  observacao: string | null;
  status: string;
  validado_por: string | null;
}

export interface MudancasOrcamento {
  titulo?: string;
  pedido_texto?: string | null;
  observacao?: string | null;
  status?: string;
  validado_por?: string | null;
  validado_em?: "agora" | null;
}

export interface ItemAtual {
  servico_calculado?: boolean;
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
  estatistica_custo: string | null;
  ajustado: boolean;
  justificativa_ajuste: string | null;
}

export interface MudancasItem {
  descricao?: string;
  unidade?: string;
  quantidade?: string;
  custo_unitario?: string | null;
  estatistica_custo?: null;
  ajustado?: true;
  justificativa_ajuste?: string | null;
}

/** Não cabe em `numeric(16, 2)`: o legado falha com 500 nesse caso. */
export class TotalForaDoLimite extends Error {
  constructor() {
    super("O total do orçamento não cabe em numeric(16, 2)");
  }
}

const LIMITE_TOTAL = 10n ** 16n;
const PRECISAO_PYTHON = 28;
const ESPACO_PYTHON = /[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const ESPACO_RUST = /[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

function aparar(texto: string, espaco: RegExp) {
  let inicio = 0;
  let fim = texto.length;
  while (inicio < fim && espaco.test(texto[inicio])) inicio++;
  while (fim > inicio && espaco.test(texto[fim - 1])) fim--;
  return texto.slice(inicio, fim);
}

/** `strip_whitespace` do Pydantic: o `trim` do Rust (propriedade White_Space do Unicode). */
export const aparaPydantic = (texto: string) => aparar(texto, ESPACO_RUST);

/** `str.strip()` do Python. */
export const aparaPython = (texto: string) => aparar(texto, ESPACO_PYTHON);

/** Valor em duas casas que cabe em `numeric(16, 2)`; senão lança `TotalForaDoLimite`. */
export const comLimite = (escalado: bigint) => {
  if (escalado >= LIMITE_TOTAL || escalado <= -LIMITE_TOTAL) throw new TotalForaDoLimite();
  return escaladoParaTexto(escalado, 2);
};

/** Total do rascunho: soma de quantidade × custo com a precisão de 28 dígitos do `Decimal` do Python. */
export function totalDoRascunho(
  itens: readonly (Pick<ItemNovo, "quantidade" | "custo_unitario"> & { custo_calculado?: string | null })[], podeVerPrecos: boolean,
): string | null {
  if (!podeVerPrecos) return null;
  let soma: DecimalExato | undefined;
  for (const item of itens) {
    if (item.custo_unitario === null) continue;
    const produto = item.custo_calculado ? lerDecimalExato(item.custo_calculado) : arredondarSignificativos(
      multiplicar(lerDecimalExato(item.quantidade), lerDecimalExato(item.custo_unitario)), PRECISAO_PYTHON);
    soma = soma ? arredondarSignificativos(somar(soma, produto), PRECISAO_PYTHON) : produto;
  }
  return soma ? comLimite(quantizar(soma, 2)) : null;
}

/** Total recalculado no banco: a soma exata dos itens com custo, arredondada em duas casas. */
export function totalRecalculado(soma: string | null, itensComCusto: number): string | null {
  if (itensComCusto === 0 || soma === null) return null;
  return comLimite(quantizar(lerDecimalExato(soma), 2));
}

export const quantidadeFixa = (texto: string) => fixo(texto, 4);
export const custoFixo = (texto: string | null) => (texto === null ? null : fixo(texto, 4));

/** `(similaridade / 100).quantize(Decimal("0.0001"))`: a tela envia em %, o banco guarda a fração. */
export function similaridadeFracao(texto: string) {
  const { coeficiente, expoente } = lerDecimalExato(texto);
  const fracao = arredondarSignificativos({ coeficiente, expoente: expoente - 2 }, PRECISAO_PYTHON);
  return escaladoParaTexto(quantizar(fracao, 4), 4);
}

export const prefixoDoCodigo = (agora: Date) => `ORC-${agora.getUTCFullYear()}-`;
export const proximoCodigo = (prefixo: string, existentes: number) => `${prefixo}${String(existentes + 1).padStart(4, "0")}`;

export function planejarEdicaoOrcamento(
  atual: OrcamentoAtual, campos: OrcamentoEdicao, usuarioId: string,
): MudancasOrcamento {
  if (campos.titulo === null) throw new ErroAcesso(400, "O título não pode ficar vazio");
  const mudancas: MudancasOrcamento = {};
  if (campos.titulo !== undefined && campos.titulo !== atual.titulo) mudancas.titulo = campos.titulo;
  for (const nome of ["pedido_texto", "observacao"] as const) {
    if (!(nome in campos)) continue;
    const novo = aparaPython(campos[nome] ?? "") || null;
    if (novo !== atual[nome]) mudancas[nome] = novo;
  }
  const status = campos.status;
  if (status != null && status !== atual.status) {
    if (status === "rascunho") {
      if (atual.validado_por !== null) mudancas.validado_por = null;
      mudancas.validado_em = null;
    } else if (atual.validado_por === null) {
      mudancas.validado_por = usuarioId;
      mudancas.validado_em = "agora";
    }
    mudancas.status = status;
  }
  return mudancas;
}

export function planejarEdicaoItem(atual: ItemAtual, campos: ItemEdicao, podeVerPrecos: boolean): MudancasItem {
  if ("custo_unitario" in campos && !podeVerPrecos) throw new ErroAcesso(403, "Sem permissão para alterar custos");
  if (campos.descricao === null) throw new ErroAcesso(400, "A descrição não pode ficar vazia");
  const mudancas: MudancasItem = {};
  for (const nome of ["descricao", "unidade"] as const) {
    const novo = campos[nome];
    if (novo != null && novo !== atual[nome]) mudancas[nome] = novo;
  }
  if (campos.quantidade != null && !decimaisIguais(campos.quantidade, atual.quantidade)) {
    mudancas.quantidade = quantidadeFixa(campos.quantidade);
    mudancas.ajustado = true;
  }
  if ("custo_unitario" in campos) {
    const novo = campos.custo_unitario ?? null;
    const igual = novo === null ? atual.custo_unitario === null
      : atual.custo_unitario !== null && decimaisIguais(novo, atual.custo_unitario);
    if (!igual) {
      mudancas.custo_unitario = custoFixo(novo);
      if (novo === null && atual.estatistica_custo !== null) mudancas.estatistica_custo = null;
      mudancas.ajustado = true;
    }
  }
  if ("justificativa" in campos) {
    const novo = campos.justificativa || null;
    if (novo !== atual.justificativa_ajuste) mudancas.justificativa_ajuste = novo;
  }
  if (mudancas.ajustado && atual.ajustado) delete mudancas.ajustado;
  return mudancas;
}
