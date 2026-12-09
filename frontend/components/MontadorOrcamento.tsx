"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/shadcn/dialog";
import { Alerta, botao, campo, card, NaoIdentificado } from "@/components/ui";
import { linhasDoCalculo, type CalculoDeServicos } from "@/lib/calculo";
import { coberturaDasLinhas, decimalDoMontador, textoDaCobertura } from "@/lib/cobertura";
import { NOME_ESTATISTICA, valorDaEstatistica } from "@/lib/estatistica";
import { casasDaUnidade, formatarMoeda, formatarNumero, lerNumero } from "@/lib/formato";
import type { Estatistica, ItemOrcamento, Material } from "@/lib/tipos";

type Ajuste = {
  incluir: boolean;
  estQtd: Estatistica;
  estCusto: Estatistica;
  /** Texto digitado pelo orçamentista; undefined = usa o valor sugerido. */
  qtdTexto?: string;
  custoTexto?: string;
};

/** `servicos`: cálculo de serviços levado ao rascunho (E3), um por `geracao_id`. */
export type RascunhoOrcamento = { nome: string; ajustes: Record<string, Ajuste>; servicos?: CalculoDeServicos | null };

const PADRAO: Ajuste = { incluir: true, estQtd: "mediana", estCusto: "mediana" };
const ESTATISTICAS: Estatistica[] = ["mediana", "media", "moda"];

function idDoItem(chave: string) {
  return `item-${chave.replace(/[^a-z0-9]/gi, "")}`;
}

function custoDigitadoInvalido(texto: string | undefined) {
  return texto !== undefined && texto.trim() !== "" && lerNumero(texto) === null;
}

function focarCampo(el: HTMLElement | null) {
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}

/** Sugestão de orçamento (M13): mediana por padrão; o orçamentista ajusta antes de salvar. */
export function MontadorOrcamento({
  materiais,
  rascunho,
  aoMudarRascunho,
  salvando,
  erroSalvar,
  aoSalvar,
  children,
}: {
  materiais: Material[];
  rascunho: RascunhoOrcamento;
  aoMudarRascunho: (rascunho: RascunhoOrcamento) => void;
  salvando: boolean;
  erroSalvar: string | null;
  aoSalvar: (itens: ItemOrcamento[]) => void;
  children: ReactNode;
}) {
  const { nome, ajustes } = rascunho;
  const [erro, setErro] = useState<string | null>(null);
  const campoNome = useRef<HTMLInputElement>(null);
  const rodape = useRef<HTMLElement>(null);

  function atualizar(chave: string, parcial: Partial<Ajuste>) {
    aoMudarRascunho({
      ...rascunho,
      ajustes: { ...ajustes, [chave]: { ...PADRAO, ...ajustes[chave], ...parcial } },
    });
  }

  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  function alternarAberto(chave: string) {
    setAbertos((atual) => {
      const novo = new Set(atual);
      if (!novo.delete(chave)) novo.add(chave);
      return novo;
    });
  }

  function aplicarEstatisticaGlobal(est: Estatistica) {
    const novos = { ...ajustes };
    for (const m of materiais) {
      const atual = { ...PADRAO, ...ajustes[m.chave] };
      const qtdOk = valorDaEstatistica(m.quantidade, est) !== null;
      const custoOk = m.custo ? valorDaEstatistica(m.custo, est) !== null : false;
      novos[m.chave] = {
        ...atual,
        estQtd: qtdOk ? est : atual.estQtd,
        estCusto: custoOk ? est : atual.estCusto,
      };
    }
    aoMudarRascunho({ ...rascunho, ajustes: novos });
  }

  const linhas = materiais.map((m) => {
    const aj = { ...PADRAO, ...ajustes[m.chave] };
    const casas = casasDaUnidade(m.unidade);
    const qtdSugerida = valorDaEstatistica(m.quantidade, aj.estQtd);
    const custoSugerido = m.custo ? valorDaEstatistica(m.custo, aj.estCusto) : null;
    const qtd = aj.qtdTexto !== undefined ? lerNumero(aj.qtdTexto) : qtdSugerida;
    const custo = aj.custoTexto !== undefined ? lerNumero(aj.custoTexto) : custoSugerido;
    return { m, aj, casas, qtdSugerida, custoSugerido, qtd, custo };
  });

  const estatisticaGlobal = (() => {
    const usadas = new Set<Estatistica>();
    for (const l of linhas) {
      usadas.add(l.aj.estQtd);
      if (l.m.custo) usadas.add(l.aj.estCusto);
    }
    return usadas.size === 1 ? [...usadas][0] : null;
  })();

  const incluidas = linhas.filter((l) => l.aj.incluir);
  const qtdInvalidas = incluidas.filter((l) => l.qtd === null);
  const custoInvalidos = incluidas.filter((l) => custoDigitadoInvalido(l.aj.custoTexto));
  const calculadas = rascunho.servicos ? linhasDoCalculo(rascunho.servicos) : [];
  const calculadasValidas = calculadas.filter((linha) => linha.quantidade !== null && linha.unidade);
  const temLinhas = materiais.length > 0 || calculadas.length > 0;
  const cobertura = textoDaCobertura(
    coberturaDasLinhas([
      ...incluidas.map((l) => ({ quantidade: decimalDoMontador(l.qtd), custoUnitario: decimalDoMontador(l.custo) })),
      ...calculadas,
    ]),
  );
  const tomPendencia = cobertura.estado === "completo" ? "text-muted" : "text-warning";

  function validarSalvamento(e: MouseEvent<HTMLButtonElement>) {
    if (!nome.trim()) {
      e.preventDefault();
      setErro("Dê um nome ao orçamento.");
      focarCampo(campoNome.current);
      return;
    }
    if (incluidas.length === 0 && calculadasValidas.length === 0) {
      e.preventDefault();
      setErro("Inclua pelo menos um item.");
      return;
    }
    if (qtdInvalidas.length > 0) {
      e.preventDefault();
      setErro("Informe uma quantidade válida (ex.: 12,5) para cada item incluído.");
      focarCampo(document.getElementById(`${idDoItem(qtdInvalidas[0].m.chave)}-q`));
      return;
    }
    if (custoInvalidos.length > 0) {
      e.preventDefault();
      setErro("Use um custo válido (ex.: 1.250,00) ou deixe o campo vazio.");
      focarCampo(document.getElementById(`${idDoItem(custoInvalidos[0].m.chave)}-c`));
      return;
    }
    setErro(null);
  }

  function salvar() {
    aoSalvar(
      incluidas.map((l) => ({
        chave: l.m.chave,
        descricao: l.m.descricao,
        unidade: l.m.unidade,
        estatisticaQuantidade: l.aj.estQtd,
        estatisticaCusto: l.aj.estCusto,
        quantidade: l.qtd as number,
        custoUnitario: l.custo,
        ajustado: l.aj.qtdTexto !== undefined || l.aj.custoTexto !== undefined,
        n: l.m.quantidade.n,
        obras: [...new Set(l.m.usos.map((u) => u.obraNome))],
        origens: l.m.usos.map((u) => u.origem),
      })),
    );
  }

  const colunas = "@3xl:grid-cols-[2.75rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem_6.5rem]";
  const rotuloCampo = "text-xs font-medium text-muted @3xl:sr-only";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="region"
        aria-label="Conteúdo da calculadora"
        tabIndex={0}
        className="@container relative min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring sm:px-6"
      >
        {children}
        {temLinhas ? (
          <div className="flex w-full max-w-md flex-col gap-1">
            <label htmlFor="nome-orcamento" className="font-medium">Nome do orçamento</label>
            <input
              id="nome-orcamento"
              ref={campoNome}
              value={nome}
              onChange={(e) => aoMudarRascunho({ ...rascunho, nome: e.target.value })}
              aria-invalid={!nome.trim() && Boolean(erro)}
              aria-describedby={!nome.trim() && erro ? "erro-orcamento" : undefined}
              className={`${campo} h-11`}
            />
          </div>
        ) : null}
        {materiais.length > 0 ? (
            <div className={`${card} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-surface-muted px-3 py-2">
                <div className="flex items-center gap-2">
                  <span id="usar-estatistica" className="text-sm font-medium">Usar</span>
                  <div role="radiogroup" aria-labelledby="usar-estatistica" className="inline-flex rounded-md border border-border-input bg-surface p-0.5">
                    {ESTATISTICAS.map((e) => (
                      <label
                        key={e}
                        className="inline-flex h-10 min-w-20 cursor-pointer items-center justify-center rounded px-3 text-sm transition-colors has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring motion-reduce:transition-none"
                      >
                        <input
                          type="radio"
                          name="estatistica-global"
                          value={e}
                          checked={estatisticaGlobal === e}
                          onChange={() => aplicarEstatisticaGlobal(e)}
                          className="sr-only"
                        />
                        {NOME_ESTATISTICA[e]}
                      </label>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-muted">
                  {estatisticaGlobal ? "Vale para quantidade e custo de todos os itens." : "Itens com estatísticas diferentes. Escolha uma para unificar."}
                </p>
              </div>
              {/* Em espaços estreitos, cada campo tem rótulo próprio. */}
              <div aria-hidden="true" className={`hidden px-3 text-xs tracking-wide text-muted uppercase @3xl:grid @3xl:h-10 @3xl:items-center @3xl:gap-3 ${colunas}`}>
                <span>Incluir</span>
                <span>Material</span>
                <span>Quantidade</span>
                <span>Custo unitário</span>
                <span className="text-right">Total</span>
                <span />
              </div>
              <ul className="divide-y divide-border">
                {linhas.map(({ m, aj, casas, qtdSugerida, custoSugerido, qtd, custo }) => {
                  const idBase = idDoItem(m.chave);
                  const aberto = abertos.has(m.chave);
                  const difereQtd = estatisticaGlobal !== null && aj.estQtd !== estatisticaGlobal;
                  const difereCusto = Boolean(m.custo) && estatisticaGlobal !== null && aj.estCusto !== estatisticaGlobal;
                  const qtdInvalida = aj.incluir && qtd === null;
                  const custoInvalido = aj.incluir && custoDigitadoInvalido(aj.custoTexto);
                  return (
                    <li
                      key={m.chave}
                      className={`grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2 gap-y-2 p-3 @3xl:items-start @3xl:gap-3 ${colunas} ${aj.incluir ? "" : "bg-surface-muted/50"}`}
                    >
                      <label className="flex size-11 cursor-pointer items-center justify-center @3xl:size-auto @3xl:h-9 @3xl:justify-start">
                        <input
                          type="checkbox"
                          checked={aj.incluir}
                          onChange={(e) => atualizar(m.chave, { incluir: e.target.checked })}
                          className="size-5 accent-[var(--primary)] @3xl:size-4"
                        />
                        <span className="sr-only">Incluir {m.descricao}</span>
                      </label>
                      <div className={`min-w-0 self-center @3xl:self-start @3xl:pt-1.5 ${aj.incluir ? "" : "opacity-60"}`}>
                        <p id={`${idBase}-nome`} className="font-medium">{m.descricao}</p>
                        <p className="text-xs text-muted">
                          {m.unidade || "Unidade não identificada"} · n = {m.quantidade.n}
                          {m.quantidade.n === 1 ? " (sem base estatística)" : ""}
                          {difereQtd ? ` · quantidade: ${NOME_ESTATISTICA[aj.estQtd].toLowerCase()}` : ""}
                          {difereCusto ? ` · custo: ${NOME_ESTATISTICA[aj.estCusto].toLowerCase()}` : ""}
                        </p>
                      </div>

                      <div className={`col-span-2 grid grid-cols-2 gap-2 @3xl:contents ${aj.incluir ? "" : "opacity-60"}`}>
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className={rotuloCampo} aria-hidden="true">Quantidade</span>
                          <div className="flex items-center gap-1.5">
                            <label htmlFor={`${idBase}-q`} className="sr-only">
                              Quantidade de {m.descricao}{m.unidade ? `, em ${m.unidade}` : ""}
                            </label>
                            <input
                              id={`${idBase}-q`}
                              inputMode="decimal"
                              disabled={!aj.incluir}
                              value={aj.qtdTexto ?? (qtdSugerida === null ? "" : formatarNumero(qtdSugerida, casas))}
                              onChange={(e) => atualizar(m.chave, { qtdTexto: e.target.value })}
                              aria-invalid={qtdInvalida}
                              aria-describedby={qtdInvalida && erro ? "erro-orcamento" : undefined}
                              className={`${campo} h-11 min-w-0 flex-1 text-right tabular-nums @3xl:h-10 ${qtdInvalida ? "border-danger" : ""}`}
                            />
                            <span className="w-8 shrink-0 text-muted">{m.unidade}</span>
                          </div>
                        </div>

                        <div className="flex min-w-0 flex-col gap-1">
                          <span className={rotuloCampo} aria-hidden="true">Custo unitário</span>
                          {m.custo ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-muted" aria-hidden="true">R$</span>
                              <label htmlFor={`${idBase}-c`} className="sr-only">
                                Custo unitário de {m.descricao}, em reais
                              </label>
                              <input
                                id={`${idBase}-c`}
                                inputMode="decimal"
                                disabled={!aj.incluir}
                                value={aj.custoTexto ?? (custoSugerido === null ? "" : formatarNumero(custoSugerido, 2))}
                                onChange={(e) => atualizar(m.chave, { custoTexto: e.target.value })}
                                aria-invalid={custoInvalido}
                                aria-describedby={custoInvalido && erro ? "erro-orcamento" : undefined}
                                className={`${campo} h-11 min-w-0 flex-1 text-right tabular-nums @3xl:h-10 ${custoInvalido ? "border-danger" : ""}`}
                              />
                            </div>
                          ) : (
                            <p className="flex h-11 items-center @3xl:h-10"><NaoIdentificado /></p>
                          )}
                        </div>
                      </div>

                      <p className={`col-span-2 flex items-baseline justify-between gap-2 @3xl:col-span-1 @3xl:block @3xl:pt-2 @3xl:text-right ${aj.incluir ? "" : "opacity-60"}`}>
                        <span className="text-xs font-medium text-muted @3xl:sr-only">Total do item</span>
                        <span className="tabular-nums">
                          {qtd !== null && custo !== null ? formatarMoeda(qtd * custo) : <NaoIdentificado />}
                        </span>
                      </p>

                      <div className="col-span-2 flex items-center justify-between gap-2 @3xl:col-span-1 @3xl:justify-end">
                        <button
                          type="button"
                          aria-expanded={aberto}
                          aria-controls={`${idBase}-ajuste`}
                          aria-label={`Ajustar ${m.descricao}`}
                          onClick={() => alternarAberto(m.chave)}
                          className="inline-flex h-10 items-center gap-1 rounded-md px-3 text-sm text-primary hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          Ajustar
                          <span aria-hidden="true" className={`inline-block transition-transform motion-reduce:transition-none ${aberto ? "rotate-180" : ""}`}>▾</span>
                        </button>
                      </div>

                      {aberto ? (
                        <div id={`${idBase}-ajuste`} className="col-span-2 space-y-3 rounded-md border border-border bg-surface-muted/50 p-3 @3xl:col-span-full">
                          <div className="grid gap-3 @xl:grid-cols-2">
                            <div className="flex flex-col gap-1">
                              <label htmlFor={`${idBase}-est-q`} className="text-xs font-medium text-muted">
                                Estatística da quantidade de {m.descricao}
                              </label>
                              <select
                                id={`${idBase}-est-q`}
                                value={aj.estQtd}
                                disabled={!aj.incluir}
                                onChange={(e) => atualizar(m.chave, { estQtd: e.target.value as Estatistica, qtdTexto: undefined })}
                                className={`${campo} h-11`}
                              >
                                {ESTATISTICAS.map((e) => (
                                  <option key={e} value={e} disabled={valorDaEstatistica(m.quantidade, e) === null}>
                                    {NOME_ESTATISTICA[e]}
                                    {valorDaEstatistica(m.quantidade, e) === null ? " (sem moda)" : ""}
                                  </option>
                                ))}
                              </select>
                              {aj.qtdTexto !== undefined ? (
                                <button
                                  type="button"
                                  onClick={() => atualizar(m.chave, { qtdTexto: undefined })}
                                  className="min-h-10 self-start text-xs text-primary hover:underline"
                                >
                                  Ajustado. Voltar à {NOME_ESTATISTICA[aj.estQtd].toLowerCase()}
                                </button>
                              ) : null}
                            </div>
                            {m.custo ? (
                              <div className="flex flex-col gap-1">
                                <label htmlFor={`${idBase}-est-c`} className="text-xs font-medium text-muted">
                                  Estatística do custo de {m.descricao}
                                </label>
                                <select
                                  id={`${idBase}-est-c`}
                                  value={aj.estCusto}
                                  disabled={!aj.incluir}
                                  onChange={(e) => atualizar(m.chave, { estCusto: e.target.value as Estatistica, custoTexto: undefined })}
                                  className={`${campo} h-11`}
                                >
                                  {ESTATISTICAS.map((e) => (
                                    <option key={e} value={e} disabled={valorDaEstatistica(m.custo!, e) === null}>
                                      {NOME_ESTATISTICA[e]}
                                      {valorDaEstatistica(m.custo!, e) === null ? " (sem moda)" : ""}
                                    </option>
                                  ))}
                                </select>
                                {aj.custoTexto !== undefined ? (
                                  <button
                                    type="button"
                                    onClick={() => atualizar(m.chave, { custoTexto: undefined })}
                                    className="min-h-10 self-start text-xs text-primary hover:underline"
                                  >
                                    Ajustado. Voltar à {NOME_ESTATISTICA[aj.estCusto].toLowerCase()}
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
        ) : null}
      </div>

      <Dialog>
        <footer ref={rodape} tabIndex={-1} aria-label="Total e salvamento" className="shrink-0 border-t border-border bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
          {erroSalvar ? (
            <div className="mb-3"><Alerta tom="danger" titulo="Orçamento não salvo">{erroSalvar}</Alerta></div>
          ) : null}
          {erro ? <p id="erro-orcamento" role="alert" className="mb-2 text-sm text-danger">{erro}</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            {temLinhas ? (
              <div>
                <p className="text-xs text-muted">{cobertura.titulo}</p>
                {cobertura.valor ? <p className="text-xl font-semibold tabular-nums sm:text-2xl">{cobertura.valor}</p> : null}
                <p className={`text-xs ${tomPendencia}`}>{cobertura.detalhe}</p>
              </div>
            ) : null}
            <DialogTrigger asChild>
              <button
                type="button"
                onClick={validarSalvamento}
                disabled={salvando || (materiais.length === 0 && calculadasValidas.length === 0)}
                className={`${botao.primario} ml-auto h-11`}
              >
                {salvando ? "Salvando…" : "Salvar orçamento"}
              </button>
            </DialogTrigger>
          </div>
        </footer>

        <DialogContent
          showCloseButton={false}
          className="app-shell border-border bg-surface! sm:max-w-md"
          onCloseAutoFocus={(e) => {
            if (salvando) {
              e.preventDefault();
              rodape.current?.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Confirmar salvamento</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              Salvar o orçamento <strong>{nome.trim()}</strong>?
            </DialogDescription>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-muted">{cobertura.titulo}</dt>
              <dd className="text-right font-semibold tabular-nums">{cobertura.valor ?? <NaoIdentificado />}</dd>
              <dt className="text-muted">Itens</dt>
              <dd className="text-right tabular-nums">{incluidas.length + calculadasValidas.length}</dd>
              {rascunho.servicos ? (
                <>
                  <dt className="text-muted">Serviços calculados</dt>
                  <dd className="text-right tabular-nums">{rascunho.servicos.servicos.length}</dd>
                </>
              ) : null}
              <dt className="text-muted">Cobertura de preço</dt>
              <dd className={`text-right tabular-nums ${tomPendencia}`}>{cobertura.detalhe}</dd>
            </dl>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <button type="button" className={botao.secundario}>Cancelar</button>
            </DialogClose>
            <DialogClose asChild>
              <button type="button" className={botao.primario} disabled={salvando} onClick={salvar}>
                Confirmar e salvar
              </button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
