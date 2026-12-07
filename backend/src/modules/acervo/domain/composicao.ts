import { createHash } from "node:crypto";

/**
 * Composição versionada (etapa E3): o que uma unidade de serviço consome. Pertence à empresa ou ao catálogo comum, e cada
 * versão é imutável. Decimais em texto (coeficiente com 10 casas, perda com 4); ausência é null, nunca zero.
 */

export const TIPOS_ITEM_COMPOSICAO = ["material", "mao_de_obra", "equipamento", "servico"] as const;
export type TipoItemComposicao = (typeof TIPOS_ITEM_COMPOSICAO)[number];

export const ORIGENS_COMPOSICAO = ["empresa", "comum"] as const;
export type OrigemComposicao = (typeof ORIGENS_COMPOSICAO)[number];

/** `fechado`: o custo vem da própria composição; `filhos`: da soma dos itens (inclusive composições filhas). */
export const USOS_CUSTO = ["fechado", "filhos"] as const;
export type UsoCusto = (typeof USOS_CUSTO)[number];

export const CODIGO_COMPOSICAO = /^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$/;
export const MAXIMO_ITENS = 500;
export const MAXIMO_CODIGOS = 500;

export interface ItemComposicao {
  tipo: TipoItemComposicao;
  codigo: string;
  descricao: string;
  unidade: string;
  coeficiente: string;
  /** Só em mão de obra; null quando não declarada. */
  especialidade: string | null;
  /** null = sem perda declarada. */
  perda_pct: string | null;
  perda_inclusa_no_coeficiente: boolean;
  /** Item `servico` que expande outra composição (da empresa ou comum, nessa ordem). */
  composicao_filha_codigo: string | null;
}

export interface Composicao {
  id: string;
  versao: number;
  codigo: string;
  descricao: string;
  unidade: string;
  origem: OrigemComposicao;
  /** Data `AAAA-MM-DD`. */
  vigente_desde: string;
  usa_custo: UsoCusto;
  itens: ItemComposicao[];
}

/** Versão nova já validada campo a campo. `fonte` só existe na curadoria do catálogo comum. */
export interface NovaComposicao {
  codigo: string;
  descricao: string;
  unidade: string;
  vigente_desde: string;
  usa_custo: UsoCusto;
  fonte?: string;
  itens: ItemComposicao[];
}

export interface PedidoDeComposicao {
  codigo: string;
  data_base: string;
  origens?: OrigemComposicao[];
}

export interface PedidoDeComposicoes {
  codigos: string[];
  data_base: string;
  origens?: OrigemComposicao[];
}

export interface PedidoValidado {
  codigos: string[];
  data_base: string;
  origens: OrigemComposicao[];
}

/** A versão não pode ser publicada: `detail` é a lista do 422 (`type`, `loc`, `msg`, `input`, `ctx`). */
export class ComposicaoInvalida extends Error {
  constructor(readonly detail: object[]) {
    super(`composição inválida: ${detail.length} problema(s)`);
    this.name = "ComposicaoInvalida";
  }
}

export const falhaDeValor = (loc: (string | number)[], input: unknown, mensagem: string) =>
  ({ type: "value_error", loc, msg: `Value error, ${mensagem}`, input, ctx: { error: {} } });

export function dataValida(texto: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const data = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === texto;
}

/** Confere o pedido da interface pública; malformado lança `RangeError`. Sem `origens`, empresa e depois comum. */
export function validarPedido(pedido: PedidoDeComposicoes): PedidoValidado {
  if (!Array.isArray(pedido.codigos) || pedido.codigos.length > MAXIMO_CODIGOS) {
    throw new RangeError(`codigos: uma lista com até ${MAXIMO_CODIGOS} códigos`);
  }
  for (const codigo of pedido.codigos) {
    if (typeof codigo !== "string" || codigo.length > 60 || !CODIGO_COMPOSICAO.test(codigo)) {
      throw new RangeError(`código de composição inválido: ${String(codigo)}`);
    }
  }
  if (typeof pedido.data_base !== "string" || !dataValida(pedido.data_base)) {
    throw new RangeError("data_base: data AAAA-MM-DD");
  }
  const origens = pedido.origens ?? [...ORIGENS_COMPOSICAO];
  if (!Array.isArray(origens) || !origens.length || origens.some((o) => !(ORIGENS_COMPOSICAO as readonly string[]).includes(o))) {
    throw new RangeError("origens: empresa, comum ou as duas");
  }
  return {
    codigos: [...new Set(pedido.codigos)], data_base: pedido.data_base,
    origens: ORIGENS_COMPOSICAO.filter((o) => origens.includes(o)),
  };
}

/**
 * Procura um caminho das filhas da versão nova de `raiz` de volta a `raiz`. `carregar` devolve as filhas diretas de cada
 * código (as de todas as versões que ainda podem vigorar), e é chamado uma vez por nível. Devolve o ciclo
 * (`[raiz, ..., raiz]`) ou null.
 */
export async function procurarCiclo(
  raiz: string, filhas: string[], carregar: (codigos: string[]) => Promise<Map<string, string[]>>,
): Promise<string[] | null> {
  const grafo = new Map<string, string[]>([[raiz, [...new Set(filhas)]]]);
  let fronteira = [...new Set(filhas)].filter((codigo) => !grafo.has(codigo));
  while (fronteira.length) {
    const arestas = await carregar(fronteira);
    const proxima = new Set<string>();
    for (const codigo of fronteira) {
      const diretas = arestas.get(codigo) ?? [];
      grafo.set(codigo, diretas);
      for (const filha of diretas) if (!grafo.has(filha)) proxima.add(filha);
    }
    fronteira = [...proxima].filter((codigo) => !grafo.has(codigo));
  }
  const visitados = new Set<string>();
  const pilha: string[][] = [[raiz]];
  while (pilha.length) {
    const caminho = pilha.pop() as string[];
    for (const filha of grafo.get(caminho[caminho.length - 1]) ?? []) {
      if (filha === raiz) return [...caminho, raiz];
      if (visitados.has(filha)) continue;
      visitados.add(filha);
      pilha.push([...caminho, filha]);
    }
  }
  return null;
}

/** Identidade do conteúdo publicado no catálogo comum: republicar o mesmo JSON não cria versão. */
export function conteudoSha256(nova: NovaComposicao): string {
  const canonico = [
    nova.codigo, nova.descricao, nova.unidade, nova.vigente_desde, nova.usa_custo, nova.fonte ?? null,
    nova.itens.map((i) => [i.tipo, i.codigo, i.descricao, i.unidade, i.coeficiente, i.especialidade, i.perda_pct,
      i.perda_inclusa_no_coeficiente, i.composicao_filha_codigo]),
  ];
  return createHash("sha256").update(JSON.stringify(canonico)).digest("hex");
}
