"use client";

import { Calculator, ListOrdered, Package, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { DialogObra } from "@/components/DialogObra";
import { ExportarReferencias } from "@/components/ExportarReferencias";
import { MontadorOrcamento, type RascunhoOrcamento } from "@/components/MontadorOrcamento";
import { QuadroMateriais } from "@/components/QuadroMateriais";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/shadcn/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Alerta, AvisoHistorico, card, Texto, Valor } from "@/components/ui";
import { idsDosItens } from "@/lib/exportacao";
import { ROTULOS, UNIDADES } from "@/lib/extracao";
import { formatarPct } from "@/lib/formato";
import { agregarMateriais } from "@/lib/materiais";
import { buscarIndicadores } from "@/lib/servico";
import { BarraSemelhanca } from "./BarraSemelhanca";
import { AvisoDeFontes, OrigemDaReferencia } from "./ObrasParecidas";
import { ServicosDoPedido } from "./ServicosDoPedido";
import type {
  ChavesPedido,
  IndicadorHistorico,
  IndicadoresDoQuadro,
  ItemOrcamento,
  ObraSemelhante,
  ResultadoPlanejamento,
} from "@/lib/tipos";

export const REFERENCIAS_PADRAO = 5;

/** Diferença acima deste limite pede validação da engenharia (provisório, pendência 4 do plano). */
const LIMITE_VALIDACAO_PCT = 30;

const estiloDaAba = "relative min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring sm:px-6";

const CONSULTA_TELA_LARGA = "(min-width: 1280px)";

function assinarTelaLarga(aviso: () => void) {
  const consulta = window.matchMedia(CONSULTA_TELA_LARGA);
  consulta.addEventListener("change", aviso);
  return () => consulta.removeEventListener("change", aviso);
}

/** Em telas largas o painel vira coluna ao lado da conversa, em vez de sobrepô-la. */
export function useTelaLarga() {
  return useSyncExternalStore(assinarTelaLarga, () => window.matchMedia(CONSULTA_TELA_LARGA).matches, () => false);
}

export type DadosDoProjeto = {
  resultado: ResultadoPlanejamento;
  selecionadas: Set<string>;
  rascunho: RascunhoOrcamento;
  erroSalvar: string | null;
};

function valorChave(chaves: ChavesPedido, chave: keyof ChavesPedido) {
  const valor = chaves[chave];
  if (typeof valor === "number") return <Valor valor={valor} unidade={UNIDADES[chave]} casas={chave === "capacidade" ? 0 : 2} />;
  return <Texto valor={valor} />;
}

/** Indicadores das referências escolhidas, lidos da API a cada mudança da seleção. */
function useIndicadores(empresaId: string | undefined, referencias: ObraSemelhante[]): IndicadoresDoQuadro {
  const pedido = referencias.map((s) => s.obra.id).join(",");
  const [lido, setLido] = useState<{ pedido: string; indicadores: IndicadorHistorico[] | null } | null>(null);
  useEffect(() => {
    if (!empresaId || !pedido) return;
    const abortar = new AbortController();
    buscarIndicadores(empresaId, referencias, abortar.signal)
      .then((indicadores) => {
        if (!abortar.signal.aborted) setLido({ pedido, indicadores });
      })
      .catch(() => {
        if (!abortar.signal.aborted) setLido({ pedido, indicadores: null });
      });
    return () => abortar.abort();
    // `pedido` resume as referências: a busca só se repete quando a seleção muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, pedido]);
  if (!empresaId) return { estado: "indisponivel" };
  if (!pedido) return { estado: "pronto", porChave: new Map() };
  if (lido?.pedido !== pedido) return { estado: "carregando" };
  if (!lido.indicadores) return { estado: "indisponivel" };
  return { estado: "pronto", porChave: new Map(lido.indicadores.map((i) => [i.chave, i])) };
}

export function PainelDoProjeto({
  dados,
  aberto,
  abaInicial = "ranking",
  empresaId,
  salvando,
  aoAlternarReferencia,
  aoMudarRascunho,
  aoSalvar,
  aoFechar,
  aoRestaurarFoco,
}: {
  dados: DadosDoProjeto;
  aberto: boolean;
  abaInicial?: "ranking" | "materiais" | "calculadora";
  empresaId?: string;
  salvando: boolean;
  aoAlternarReferencia: (id: string) => void;
  aoMudarRascunho: (rascunho: RascunhoOrcamento) => void;
  aoSalvar: (itens: ItemOrcamento[]) => void;
  aoFechar: () => void;
  aoRestaurarFoco: () => void;
}) {
  const [obraAberta, setObraAberta] = useState<ObraSemelhante | null>(null);
  const { resultado, selecionadas, rascunho, erroSalvar } = dados;
  const referencias = useMemo(
    () => resultado.semelhantes.filter((s) => selecionadas.has(s.obra.id)),
    [resultado, selecionadas],
  );
  const materiais = useMemo(() => agregarMateriais(referencias.map((s) => s.obra)), [referencias]);
  const indicadores = useIndicadores(empresaId, referencias);
  const idsParaExportar = useMemo(() => idsDosItens(materiais), [materiais]);

  const larga = useTelaLarga();

  const conteudo = (
    <Tabs defaultValue={abaInicial} className="min-h-0 min-w-0 flex-1 gap-0">
      <div className="shrink-0 border-b border-border px-4 pb-3 sm:px-6">
        <TabsList aria-label="Dados do projeto" className="grid w-full grid-cols-3 group-data-[orientation=horizontal]/tabs:h-auto">
          <TabsTrigger value="ranking" className="min-h-10 px-1">
            <ListOrdered aria-hidden="true" /> Ranking
          </TabsTrigger>
          <TabsTrigger value="materiais" className="min-h-10 px-1">
            <Package aria-hidden="true" /> Materiais
          </TabsTrigger>
          <TabsTrigger value="calculadora" className="min-h-10 px-1">
            <Calculator aria-hidden="true" /> Calculadora
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="ranking" className={estiloDaAba}>
        <div className="flex flex-col gap-4">
          <AvisoHistorico />
          <details className={`${card} p-3`}>
            <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Dados identificados no pedido
            </summary>
            <dl className="mt-2 grid gap-x-4 sm:grid-cols-2">
              {(Object.keys(ROTULOS) as (keyof ChavesPedido)[]).map((chave) => (
                <div key={chave} className="flex justify-between gap-2 border-b border-border py-1">
                  <dt className="text-muted">{ROTULOS[chave]}</dt>
                  <dd className="text-right wrap-anywhere">{valorChave(resultado.chaves, chave)}</dd>
                </div>
              ))}
            </dl>
            <details className="mt-3">
              <summary className="cursor-pointer rounded-sm text-xs font-medium text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                Ver pedido convertido em Markdown
              </summary>
              <pre className="mt-2 overflow-x-auto rounded-md bg-surface-muted p-3 font-mono text-xs">{resultado.markdown}</pre>
            </details>
          </details>
          <AvisoDeFontes fontes={resultado.fontesIndisponiveis ?? []} />
          {resultado.semelhantes.length === 0 ? (
            resultado.fontesIndisponiveis?.length ? null : (
              <p className={`${card} p-4`}>
                {resultado.base === "comum" ? "Nenhuma obra-modelo da base comum correspondeu a este pedido." : "Nenhuma obra do acervo correspondeu a este pedido."}
              </p>
            )
          ) : (
            <>
              <p className="text-sm text-muted">Selecione as obras que servirão de base para os materiais e a calculadora.</p>
              <ol className="flex flex-col gap-3">
                {resultado.semelhantes.map((s, posicao) => {
                  const grandes = s.comparados.filter((c) => Math.abs(c.diferencaPct) > LIMITE_VALIDACAO_PCT);
                  const marcada = selecionadas.has(s.obra.id);
                  return (
                    <li key={s.obra.id} className={`${card} p-4 ${marcada ? "border-primary! bg-primary-soft!" : ""}`}>
                      <div className="flex items-start gap-3">
                        <span className="mt-1.5 grid size-8 shrink-0 place-items-center rounded-md bg-surface-muted text-xs font-semibold tabular-nums" aria-hidden="true">
                          {posicao + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() => setObraAberta(s)}
                            className="min-h-9 rounded-sm text-left font-semibold wrap-anywhere text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {s.obra.nome}
                          </button>
                          <OrigemDaReferencia semelhante={s} />
                          <p className="text-xs wrap-anywhere text-muted">
                            {s.obra.tipologia} · {s.obra.ano ?? "ano não identificado"}
                            {s.obra.arquivo ? <> · <span className="font-mono">{s.obra.arquivo}</span></> : null}
                          </p>
                          <div className="mt-2 max-w-xs"><BarraSemelhanca nome={s.obra.nome} valor={s.similaridade} /></div>
                        </div>
                      </div>
                      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                        <dt className="text-muted">Área</dt>
                        <dd className="text-right"><Valor valor={s.obra.area} unidade="m²" /></dd>
                        <dt className="text-muted">Capacidade</dt>
                        <dd className="text-right"><Valor valor={s.obra.capacidade} unidade="t" casas={0} /></dd>
                        <dt className="text-muted">Fundação</dt>
                        <dd className="text-right wrap-anywhere"><Texto valor={s.obra.fundacao} /></dd>
                      </dl>
                      {grandes.length ? (
                        <div className="mt-2">
                          <Alerta tom="warning" titulo="Requer validação da engenharia">
                            {grandes.map((g) => `${g.campo} ${g.diferencaPct > 0 ? "+" : ""}${formatarPct(g.diferencaPct)}`).join(", ")}
                          </Alerta>
                        </div>
                      ) : null}
                      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2 border-t border-border font-medium">
                        <input
                          type="checkbox"
                          checked={marcada}
                          onChange={() => aoAlternarReferencia(s.obra.id)}
                          className="size-5 accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        />
                        Usar como referência<span className="sr-only"> {s.obra.nome}</span>
                      </label>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      </TabsContent>

      <TabsContent value="materiais" className={estiloDaAba}>
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Materiais das obras de referência</h2>
          <ExportarReferencias empresaId={empresaId} ids={idsParaExportar} />
          <QuadroMateriais materiais={materiais} indicadores={indicadores} />
        </div>
      </TabsContent>

      <TabsContent value="calculadora" className="flex min-h-0 min-w-0 flex-col data-[state=inactive]:hidden">
        <MontadorOrcamento
          rascunho={rascunho}
          aoMudarRascunho={aoMudarRascunho}
          materiais={materiais}
          salvando={salvando}
          erroSalvar={erroSalvar}
          aoSalvar={aoSalvar}
        >
          <div className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Sugestão de orçamento</h2>
            {materiais.length ? (
              <>
                <AvisoHistorico />
                <p className="text-sm text-muted">
                  Os valores iniciais usam a mediana das obras selecionadas. Você pode escolher média ou moda e ajustar os valores antes de salvar.
                </p>
              </>
            ) : (
              <p className={`${card} p-4`}>Calcule serviços pelas medidas do pedido ou selecione obras na aba Ranking para usar itens de referência.</p>
            )}
            <div className="border-t border-border pt-4">
              <ServicosDoPedido
                empresaId={empresaId}
                revisao={resultado.revisao}
                noRascunho={rascunho.servicos ?? null}
                precos
                aoLevarAoRascunho={(servicos) => aoMudarRascunho({ ...rascunho, servicos })}
              />
            </div>
          </div>
        </MontadorOrcamento>
      </TabsContent>
    </Tabs>
  );

  const resumo = `${resultado.semelhantes.length} ${resultado.semelhantes.length === 1 ? "obra encontrada" : "obras encontradas"} · ${selecionadas.size} ${selecionadas.size === 1 ? "referência selecionada" : "referências selecionadas"}`;

  if (larga) {
    if (!aberto) return null;
    return (
      <section
        aria-label="Dados do projeto"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !obraAberta && !e.defaultPrevented) {
            aoFechar();
            aoRestaurarFoco();
          }
        }}
        className="relative flex min-h-0 w-[28rem] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface text-foreground shadow-xs 2xl:w-[34rem]"
      >
        <header className="relative flex flex-col gap-1.5 px-4 pt-4 pr-16 sm:px-6 sm:pr-16">
          <h2 className="text-xl font-semibold">Dados do projeto</h2>
          <p className="text-sm text-muted">{resumo}</p>
          <button
            type="button"
            onClick={() => {
              aoFechar();
              aoRestaurarFoco();
            }}
            className="absolute top-4 right-4 grid size-10 place-items-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:right-6"
          >
            <X className="size-5" aria-hidden="true" />
            <span className="sr-only">Fechar dados do projeto</span>
          </button>
        </header>
        <div className="mt-4 flex min-h-0 flex-1 flex-col">{conteudo}</div>
        <DialogObra item={obraAberta} empresa={empresaId} aoFechar={() => setObraAberta(null)} />
      </section>
    );
  }

  return (
    <Sheet open={aberto} onOpenChange={(open) => { if (!open) aoFechar(); }}>
      <SheetContent
        className="app-shell w-full gap-0 border-l-0 border-border bg-surface! text-foreground sm:max-w-2xl sm:border-l"
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          aoRestaurarFoco();
        }}
        onEscapeKeyDown={(e) => {
          if (obraAberta) {
            e.preventDefault();
            setObraAberta(null);
          }
        }}
      >
        <SheetHeader className="relative px-4 pt-[calc(1rem+env(safe-area-inset-top))] pr-16 sm:px-6 sm:pr-16">
          <SheetTitle className="text-xl">Dados do projeto</SheetTitle>
          <SheetDescription>
            {resumo}
          </SheetDescription>
          <SheetClose className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-4 grid size-10 place-items-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:right-6">
            <X className="size-5" aria-hidden="true" />
            <span className="sr-only">Fechar dados do projeto</span>
          </SheetClose>
        </SheetHeader>

        {conteudo}
        <DialogObra item={obraAberta} empresa={empresaId} aoFechar={() => setObraAberta(null)} />
      </SheetContent>
    </Sheet>
  );
}
