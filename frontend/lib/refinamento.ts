import { extrairChaves, lerNumero, ROTULOS, UNIDADES } from "@/lib/extracao";
import type {
  CampoConsolidado,
  CampoDaBusca,
  ChavesPedido,
  Fundacao,
  OrigemDoCampo,
  PendenciaDoPedido,
  ResultadoPlanejamento,
  Tipologia,
} from "@/lib/tipos";

export type Respostas = Partial<Record<keyof ChavesPedido, string>>;

export const CAMPOS_DA_BUSCA: readonly CampoDaBusca[] = ["tipologia", "area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"];
const NUMERICOS = new Set<keyof ChavesPedido>(["area", "capacidade", "comprimento", "largura", "altura"]);
const MAXIMO_TEXTO = 80;

export const campoDoRotulo = (rotulo: string) =>
  (Object.keys(ROTULOS) as (keyof ChavesPedido)[]).find((campo) => ROTULOS[campo] === rotulo);

export function camposEmConflito(pendencias: readonly PendenciaDoPedido[] = []) {
  return new Set(pendencias.flatMap((p) => (p.tipo === "conflito" && p.campo ? [p.campo] : [])));
}

/**
 * Chaves confirmadas a partir da resposta do assistente: o valor de `campos` quando ele vem, senão `chaves`.
 * Campo com pendência de conflito nunca conta como confirmado: fica nulo até o orçamentista responder.
 */
export function chavesConfirmadas(
  chaves: ChavesPedido,
  campos: Partial<Record<CampoDaBusca, CampoConsolidado>> | undefined,
  pendencias: readonly PendenciaDoPedido[] | undefined,
): ChavesPedido {
  const conflitos = camposEmConflito(pendencias);
  const confirmadas = { ...chaves };
  for (const campo of CAMPOS_DA_BUSCA) {
    const valor = conflitos.has(campo) ? null : campos ? (campos[campo]?.valor ?? null) : chaves[campo];
    definir(confirmadas, campo, valor === null ? null : NUMERICOS.has(campo) ? Number(valor) : valor);
  }
  return confirmadas;
}

function definir(chaves: ChavesPedido, campo: keyof ChavesPedido, valor: string | number | null) {
  (chaves as Record<keyof ChavesPedido, string | number | null>)[campo] = valor;
}

function lerResposta(campo: keyof ChavesPedido, texto: string): string | number | null {
  if (NUMERICOS.has(campo)) {
    const numero = /^\d[\d.]*(?:,\d+)?/.exec(texto);
    const valor = numero ? lerNumero(numero[0]) : null;
    return valor !== null && valor > 0 ? valor : null;
  }
  if (campo === "uf") return extrairChaves(texto).chaves.uf ?? extrairChaves(texto.toUpperCase()).chaves.uf;
  if (texto.length > MAXIMO_TEXTO) return null;
  if (campo === "tipologia") return extrairChaves(texto).chaves.tipologia ?? (texto as Tipologia);
  if (campo === "fundacao") return extrairChaves(texto).chaves.fundacao ?? (texto as Fundacao);
  return texto;
}

/** Aplica sobre as chaves do turno anterior só os campos respondidos; o resto fica como estava. */
export function aplicarRespostas(base: ChavesPedido, respostas: Respostas) {
  const chaves = { ...base };
  const alterados: (keyof ChavesPedido)[] = [];
  const invalidos: (keyof ChavesPedido)[] = [];
  for (const [campo, bruto] of Object.entries(respostas) as [keyof ChavesPedido, string | undefined][]) {
    const texto = bruto?.trim();
    if (!texto) continue;
    const valor = lerResposta(campo, texto);
    if (valor === null) invalidos.push(campo);
    else if (valor !== base[campo]) {
      definir(chaves, campo, valor);
      alterados.push(campo);
    }
  }
  return { chaves, alterados, invalidos };
}

const RESPOSTA: OrigemDoCampo = { fonte: "pedido", nome: "Resposta do orçamentista" };

/** Campos e pendências do turno refinado: os respondidos ganham a origem da resposta e saem do conflito. */
export function camposRefinados(
  anterior: Pick<ResultadoPlanejamento, "campos" | "pendencias">,
  chaves: ChavesPedido,
  alterados: readonly (keyof ChavesPedido)[],
) {
  const campos: Partial<Record<CampoDaBusca, CampoConsolidado>> = { ...anterior.campos };
  for (const campo of alterados) {
    if (campo === "cidade") continue;
    campos[campo] = { valor: String(chaves[campo]), unidade: UNIDADES[campo] ?? null, origens: [RESPOSTA] };
  }
  const pendencias = (anterior.pendencias ?? []).filter((p) => !(p.tipo === "conflito" && p.campo && alterados.includes(p.campo)));
  return { campos, pendencias };
}

export function descreverOrigens(origens: readonly OrigemDoCampo[]) {
  return origens.map((o) => o.nome ?? (o.fonte === "anexo" ? `anexo ${o.anexo ?? ""}`.trim() : "texto do pedido")).join(", ");
}

/** Aplica a resposta só se o turno de origem ainda for o último; resposta atrasada de turno antigo é ignorada. */
export function atualizarSeMaisRecente<T extends { id: string }>(turnos: T[], id: string, atualizar: (turno: T) => T): T[] {
  const ultimo = turnos.at(-1);
  if (!ultimo || ultimo.id !== id) return turnos;
  return [...turnos.slice(0, -1), atualizar(ultimo)];
}
