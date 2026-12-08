export const CHAVE_SESSAO = "traco:projetar";

export type ResumoDoRascunho = { pedido: string; mensagens: number; temProjeto: boolean };

export function assinarRascunho(aviso: () => void) {
  window.addEventListener("storage", aviso);
  return () => window.removeEventListener("storage", aviso);
}

/** Texto bruto do rascunho (string estável, própria para useSyncExternalStore). */
export function lerRascunhoBruto(): string | null {
  try {
    return sessionStorage.getItem(CHAVE_SESSAO);
  } catch {
    return null;
  }
}

/** Resumo do rascunho da empresa ativa; rascunho de outra empresa não aparece. */
export function resumirRascunho(bruto: string | null, empresa: string | undefined): ResumoDoRascunho | null {
  if (!bruto || !empresa) return null;
  try {
    const dados = JSON.parse(bruto) as { empresa?: string; turnos?: { pedido?: string; tipo?: string }[]; texto?: string };
    if (dados.empresa !== empresa) return null;
    const turnos = dados.turnos ?? [];
    const pedido = (dados.texto?.trim() || [...turnos].reverse().find((t) => t.pedido)?.pedido || "").trim();
    if (!turnos.length && !pedido) return null;
    return { pedido, mensagens: turnos.length, temProjeto: turnos.some((t) => t.tipo === "pronto") };
  } catch {
    return null;
  }
}
