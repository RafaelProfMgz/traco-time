import { ArrowUpRight, Info } from "lucide-react";
import type { ReactNode } from "react";
import { formatarNumero } from "@/lib/formato";

// Peças visuais pequenas, seguindo DESIGN.md.

const foco = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const desabilitado = "disabled:cursor-default disabled:opacity-50";
const transicao = "transition-colors duration-150 ease-out";
const pressionar = "active:scale-[0.97] motion-reduce:active:scale-100";

export const botao = {
  primario: `inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover disabled:hover:bg-primary ${transicao} ${pressionar} ${foco} ${desabilitado}`,
  /** Amarelo-sinal: só "Novo orçamento" e o próximo passo em destaque (no máximo um por tela). */
  sinal: `inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 font-semibold text-accent-foreground hover:brightness-105 ${transicao} ${pressionar} ${foco} ${desabilitado}`,
  secundario: `inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border-input bg-surface px-4 font-medium hover:bg-surface-muted ${transicao} ${pressionar} ${foco} ${desabilitado}`,
  fantasma: `inline-flex h-8 items-center justify-center gap-1 rounded-lg px-2 font-medium text-primary hover:bg-surface-muted ${transicao} ${foco} ${desabilitado}`,
  pequeno: `inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border-input bg-surface px-3 font-medium hover:bg-surface-muted ${transicao} ${foco} ${desabilitado}`,
  perigo: `inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-danger px-4 font-semibold text-surface hover:brightness-110 ${transicao} ${pressionar} ${foco} ${desabilitado}`,
};

export const campo = `rounded-lg border border-border-input bg-surface px-3 ${transicao} ${foco}`;

export const card = "rounded-xl border border-border bg-surface";

/** Card do próximo passo: filete sinal à esquerda (DESIGN.md seção 5). */
export const cardDestaque = "rounded-xl border border-border border-l-[3px] border-l-accent bg-surface";

/** Ausência explícita (DESIGN.md 2.4): nenhum valor é presumido. */
export function NaoIdentificado() {
  return (
    <span
      title="O dado não consta no documento de origem. Nenhum valor foi presumido."
      className="inline-block rounded border border-dashed border-border-input px-1.5 text-xs whitespace-nowrap text-muted italic"
    >
      não identificado
    </span>
  );
}

/** Número com unidade em muted; null vira "não identificado". */
export function Valor({
  valor,
  unidade,
  casas = 2,
}: {
  valor: number | null | undefined;
  unidade?: string;
  casas?: number;
}) {
  if (valor === null || valor === undefined) return <NaoIdentificado />;
  return (
    <span className="whitespace-nowrap">
      <span className="tabular-nums">{formatarNumero(valor, casas)}</span>
      {unidade ? <span className="text-muted"> {unidade}</span> : null}
    </span>
  );
}

export function Texto({ valor }: { valor: string | null | undefined }) {
  if (!valor) return <NaoIdentificado />;
  return <>{valor}</>;
}

export const AVISO_HISTORICO =
  "Referência histórica. Não confirma aplicabilidade à nova obra; a validação é do profissional habilitado.";

/**
 * Aviso fixo (M16) nos resultados, no quadro de materiais, no dialog e no PDF.
 * `compacto` troca o bloco cheio por uma linha com ícone, para telas de detalhe.
 */
export function AvisoHistorico({ className = "", compacto = false }: { className?: string; compacto?: boolean }) {
  if (compacto) {
    return (
      <p role="note" className={`flex items-start gap-2 text-sm text-muted ${className}`}>
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary-text" />
        <span>
          <strong className="font-semibold text-foreground">Referência histórica.</strong> Não confirma
          aplicabilidade à nova obra; a validação é do profissional habilitado.
        </span>
      </p>
    );
  }
  return (
    <p
      role="note"
      className={`rounded-lg border-l-4 border-primary bg-primary-soft px-4 py-3 text-foreground ${className}`}
    >
      <strong className="font-semibold">Referência histórica.</strong> Não confirma aplicabilidade à
      nova obra; a validação é do profissional habilitado.
    </p>
  );
}

export function Alerta({
  tom,
  titulo,
  children,
}: {
  tom: "warning" | "danger" | "success";
  titulo: string;
  children?: ReactNode;
}) {
  const cores =
    tom === "warning"
      ? "border-warning bg-warning-bg text-warning"
      : tom === "success"
        ? "border-success bg-surface text-success"
        : "border-danger bg-surface text-danger";
  return (
    <div role={tom === "success" ? "status" : "alert"} className={`rounded-lg border-l-4 px-4 py-3 ${cores}`}>
      <p className="font-semibold">{titulo}</p>
      {children ? <div className="mt-1 text-foreground">{children}</div> : null}
    </div>
  );
}

/** Barra de similaridade com faixas do DESIGN.md (provisórias). Sempre com o número em texto. */
export function Similaridade({ valor }: { valor: number }) {
  const cor = valor >= 80 ? "bg-success" : valor >= 50 ? "bg-warning" : "bg-danger";
  const faixa = valor >= 80 ? "alta" : valor >= 50 ? "média" : "baixa";
  return (
    <div className="flex items-center gap-2" title={`Similaridade ${faixa}`}>
      <div className="h-2 w-20 overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
        <div className={`h-full ${cor} transition-[width] duration-300 ease-out`} style={{ width: `${valor}%` }} />
      </div>
      <span className="text-xs font-semibold tabular-nums">{valor}%</span>
      <span className="sr-only">similaridade {faixa}</span>
    </div>
  );
}

export function Fonte({
  obra,
  arquivo,
  aba,
  linha,
}: {
  obra: string;
  arquivo: string;
  aba: string;
  linha: number;
}) {
  return <Carimbo obra={obra} arquivo={arquivo} local={`aba ${aba}, linha ${linha}`} />;
}

/**
 * Carimbo de origem (DESIGN.md 5.3): como o carimbo do desenho técnico. Arquivo em mono, revisão e
 * local (página ou aba e linha); com `href`, o link "Abrir fonte".
 */
export function Carimbo({
  obra,
  arquivo,
  revisao,
  local,
  href,
  aoAbrir,
  className = "",
}: {
  obra?: string | null;
  arquivo: string;
  revisao?: string | null;
  local?: string | null;
  href?: string;
  aoAbrir?: () => void;
  className?: string;
}) {
  const abrir = "inline-flex items-center gap-0.5 font-medium text-primary underline-offset-2 hover:underline " + foco;
  return (
    <span
      className={`inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded border border-border bg-surface-muted/60 px-1.5 py-0.5 text-xs text-muted ${className}`}
    >
      <span className="sr-only">Origem: </span>
      {obra ? <span className="text-foreground">{obra}</span> : null}
      <span className="truncate font-mono text-[0.75rem] text-foreground">{arquivo}</span>
      {revisao ? <span>rev. {revisao}</span> : null}
      {local ? <span>{local}</span> : null}
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className={abrir}>
          Abrir fonte <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </a>
      ) : aoAbrir ? (
        <button type="button" onClick={aoAbrir} className={abrir}>
          Abrir fonte <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}

const TOM_SITUACAO: Record<string, string> = {
  rascunho: "border border-border-input bg-transparent text-foreground",
  validado: "bg-[color-mix(in_srgb,var(--foreground)_12%,var(--surface))] text-foreground",
  enviado: "bg-primary-soft text-primary",
  aprovado: "border border-success/40 bg-surface text-success",
  recusado: "border border-danger/40 bg-surface text-danger",
  revisado: "border border-success/40 bg-surface text-success",
  pendente: "border border-dashed border-warning text-warning",
};

/** Situação do orçamento: cor e texto juntos (a cor nunca é o único sinal). */
export function SeloSituacao({ status, rotulo }: { status: string; rotulo: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${TOM_SITUACAO[status] ?? "bg-surface-muted text-foreground"}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {rotulo}
    </span>
  );
}
