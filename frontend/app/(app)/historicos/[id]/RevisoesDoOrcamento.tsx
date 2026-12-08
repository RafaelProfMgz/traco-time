"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DetalheDoServico } from "@/components/DetalheDoServico";
import { Logo } from "@/components/Logo";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadcn/dialog";
import { TabelaRolavel } from "@/components/TabelaRolavel";
import { Alerta, botao, campo, card, NaoIdentificado, Texto } from "@/components/ui";
import type { FichaDoOrcamento } from "@/lib/acervo";
import type { ServicoCalculado } from "@/lib/calculo";
import { textoDaCobertura } from "@/lib/cobertura";
import { entregarArquivo } from "@/lib/exportacao";
import { formatarData, formatarMoeda, formatarNumeroLivre, formatarPct } from "@/lib/formato";
import {
  baixarPlanilhaDaRevisao,
  coberturaDaRevisao,
  emitirRevisao,
  lerBdi,
  lerServicosDoOrcamento,
  listarRevisoes,
  MAXIMO_TEXTO_DA_REVISAO,
  nomeDaPlanilha,
  obterRevisao,
  pedidoDeRevisao,
  RascunhoMudou,
  ROTULOS_DO_ESTADO,
  type EstadoDaRevisao,
  type FormatoDaPlanilha,
  resumoDaRevisao,
  type RevisaoOrcamento,
  type RevisaoOrcamentoResumo,
} from "@/lib/revisoes";

const valorOuPendencia = (valor: string | null | undefined, formatar: (n: number) => string) => {
  const numero = valor === null || valor === undefined || valor === "" ? NaN : Number(valor);
  return Number.isFinite(numero) ? formatar(numero) : <NaoIdentificado />;
};

const mensagem = (causa: unknown, padrao: string) => (causa instanceof Error ? causa.message : padrao);

/** Etapa E5: emitir, listar e abrir revisões gravadas. A impressão da revisão lê a revisão, não o rascunho. */
export function RevisoesDoOrcamento({ orcamento, empresa }: { orcamento: FichaDoOrcamento; empresa: { id: string; nome: string } }) {
  const [revisoes, setRevisoes] = useState<RevisaoOrcamentoResumo[] | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [aberta, setAberta] = useState<RevisaoOrcamento | null>(null);
  const [abrindo, setAbrindo] = useState<number | null>(null);
  const [erroAbrir, setErroAbrir] = useState<string | null>(null);
  const [servicos] = useState<ServicoCalculado[]>(() => lerServicosDoOrcamento(orcamento.id));
  const precos = orcamento.pode_ver_precos;

  useEffect(() => {
    const abortar = new AbortController();
    listarRevisoes(empresa.id, orcamento.id, abortar.signal)
      .then((lista) => {
        if (!abortar.signal.aborted) setRevisoes(lista);
      })
      .catch((causa: unknown) => {
        if (!abortar.signal.aborted) setErroLista(mensagem(causa, "Não foi possível listar as revisões."));
      });
    return () => abortar.abort();
  }, [empresa.id, orcamento.id]);

  async function abrir(numero: number) {
    setAbrindo(numero);
    setErroAbrir(null);
    try {
      setAberta(await obterRevisao(empresa.id, orcamento.id, numero));
      requestAnimationFrame(() => document.getElementById("revisao-aberta")?.focus());
    } catch (causa) {
      setErroAbrir(mensagem(causa, "Não foi possível abrir a revisão."));
    } finally {
      setAbrindo(null);
    }
  }

  function emitida(revisao: RevisaoOrcamento) {
    setRevisoes((atual) => [resumoDaRevisao(revisao), ...(atual ?? []).filter((r) => r.numero !== revisao.numero)]);
    setAberta(revisao);
    requestAnimationFrame(() => document.getElementById("revisao-aberta")?.focus());
  }

  return (
    <section aria-labelledby="titulo-revisoes" className="secao-revisoes flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 id="titulo-revisoes" className="text-xl font-bold">Revisões emitidas</h2>
          <p className="text-sm text-muted">Cada revisão guarda os valores, as fontes e a memória de cálculo do momento em que foi emitida.</p>
        </div>
        <EmitirRevisao orcamento={orcamento} empresaId={empresa.id} servicos={servicos} aoEmitir={emitida} />
      </div>

      {erroLista ? (
        <Alerta tom="danger" titulo="Revisões indisponíveis"><p>{erroLista}</p></Alerta>
      ) : revisoes === null ? (
        <p role="status" className="text-sm text-muted">Carregando revisões…</p>
      ) : revisoes.length === 0 ? (
        <p className="text-sm text-muted">Nenhuma revisão emitida. O rascunho continua editável até a primeira emissão.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {revisoes.map((r) => {
            const cobertura = textoDaCobertura(coberturaDaRevisao(r));
            return (
              <li key={r.numero} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    Revisão {r.numero}
                    <span className={`ml-2 text-sm font-normal ${r.estado === "preliminar" ? "text-warning" : "text-success"}`}>{ROTULOS_DO_ESTADO[r.estado]}</span>
                  </p>
                  <p className="text-xs text-muted">
                    <time dateTime={r.criada_em}>{formatarData(r.criada_em)}</time>
                    {r.responsavel.nome ? ` · ${r.responsavel.nome}` : ""}
                    {precos ? ` · ${cobertura.completo}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void abrir(r.numero)}
                  disabled={abrindo !== null}
                  aria-pressed={aberta?.numero === r.numero}
                  className={botao.pequeno}
                >
                  {abrindo === r.numero ? "Abrindo…" : `Abrir revisão ${r.numero}`}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {erroAbrir ? <Alerta tom="danger" titulo="Revisão não aberta"><p>{erroAbrir}</p></Alerta> : null}

      {aberta ? (
        <RevisaoAberta revisao={aberta} orcamento={orcamento} empresa={empresa} aoFechar={() => setAberta(null)} />
      ) : null}
    </section>
  );
}

function EmitirRevisao({
  orcamento,
  empresaId,
  servicos,
  aoEmitir,
}: {
  orcamento: FichaDoOrcamento;
  empresaId: string;
  servicos: ServicoCalculado[];
  aoEmitir: (revisao: RevisaoOrcamento) => void;
}) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [estado, setEstado] = useState<EstadoDaRevisao>("preliminar");
  const [escopo, setEscopo] = useState("");
  const [exclusoes, setExclusoes] = useState("");
  const [premissas, setPremissas] = useState("");
  const [bdi, setBdi] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [mudou, setMudou] = useState(false);
  const [emitindo, setEmitindo] = useState(false);
  const emAndamento = useRef(false);
  const chave = useRef<string | null>(null);

  function abrirDialogo(v: boolean) {
    if (emitindo) return;
    if (v && !aberto) chave.current = crypto.randomUUID();
    setAberto(v);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (emAndamento.current) return;
    const lido = lerBdi(bdi);
    if ("erro" in lido) return setErro(lido.erro);
    emAndamento.current = true;
    setEmitindo(true);
    setErro(null);
    setMudou(false);
    try {
      const revisao = await emitirRevisao(
        empresaId,
        orcamento.id,
        pedidoDeRevisao({ chave: (chave.current ??= crypto.randomUUID()), estado, escopo, exclusoes, premissas, bdi: lido.bdi, servicos, rascunhoVersao: orcamento.rascunho_versao }),
      );
      chave.current = null;
      setAberto(false);
      aoEmitir(revisao);
    } catch (causa) {
      setMudou(causa instanceof RascunhoMudou);
      setErro(mensagem(causa, "Não foi possível emitir a revisão."));
    } finally {
      emAndamento.current = false;
      setEmitindo(false);
    }
  }

  const area = (rotulo: string, valor: string, mudar: (v: string) => void, sufixo: string, ajuda?: string) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-${sufixo}`} className="text-sm font-medium">{rotulo}</label>
      <textarea
        id={`${id}-${sufixo}`}
        rows={3}
        maxLength={MAXIMO_TEXTO_DA_REVISAO}
        value={valor}
        onChange={(e) => mudar(e.target.value)}
        aria-describedby={ajuda ? `${id}-${sufixo}-ajuda` : undefined}
        className={`${campo} py-2 leading-relaxed`}
      />
      {ajuda ? <span id={`${id}-${sufixo}-ajuda`} className="text-xs text-muted">{ajuda}</span> : null}
    </div>
  );

  return (
    <Dialog open={aberto} onOpenChange={abrirDialogo}>
      <button type="button" onClick={() => abrirDialogo(true)} className={botao.primario}>Emitir revisão</button>
      <DialogContent className="app-shell max-h-[90dvh] overflow-y-auto border-border bg-surface! sm:max-w-xl">
        <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Emitir revisão</DialogTitle>
            <DialogDescription>
              A revisão grava uma cópia do rascunho atual. Mudanças posteriores no rascunho ou nas tabelas de preço não a alteram.
            </DialogDescription>
          </DialogHeader>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Tipo</legend>
            {(["preliminar", "aprovada"] as const).map((e) => (
              <label key={e} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2 has-checked:border-primary has-checked:bg-primary-soft">
                <input type="radio" name={`${id}-estado`} value={e} checked={estado === e} onChange={() => setEstado(e)} className="mt-1 size-4 accent-[var(--primary)]" />
                <span>
                  <span className="block font-medium">{ROTULOS_DO_ESTADO[e]}</span>
                  <span className="block text-xs text-muted">
                    {e === "preliminar" ? "Parecer com parte do escopo ou dos preços pendente. Sai marcado como preliminar." : "Revisada pelo responsável técnico. As pendências continuam listadas."}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          {area("Escopo coberto", escopo, setEscopo, "escopo")}
          {area("Exclusões", exclusoes, setExclusoes, "exclusoes", "O que não está no preço.")}
          {area("Premissas", premissas, setPremissas, "premissas")}

          <div className="flex max-w-48 flex-col gap-1">
            <label htmlFor={`${id}-bdi`} className="text-sm font-medium">BDI (%)</label>
            <input
              id={`${id}-bdi`}
              inputMode="decimal"
              value={bdi}
              onChange={(e) => setBdi(e.target.value)}
              aria-describedby={`${id}-bdi-ajuda`}
              className={`${campo} h-11 text-right tabular-nums`}
            />
            <span id={`${id}-bdi-ajuda`} className="text-xs text-muted">Vazio: sem BDI.</span>
          </div>

          <p className="text-sm text-muted">
            {servicos.length
              ? `${servicos.length} ${servicos.length === 1 ? "serviço calculado" : "serviços calculados"} no Planejar entram com a memória de cálculo.`
              : "Sem serviços calculados no Planejar: a revisão leva só os itens do rascunho."}
          </p>

          {erro ? (
            <Alerta tom="danger" titulo={mudou ? "O rascunho mudou" : "Revisão não emitida"}>
              <p>{erro}</p>
              {mudou ? (
                <button type="button" onClick={() => window.location.reload()} className={`${botao.secundario} mt-2`}>Recarregar a página</button>
              ) : null}
            </Alerta>
          ) : null}

          <DialogFooter>
            <DialogClose asChild>
              <button type="button" disabled={emitindo} className={botao.secundario}>Cancelar</button>
            </DialogClose>
            <button type="submit" disabled={emitindo} className={botao.primario}>
              {emitindo ? "Emitindo…" : estado === "preliminar" ? "Emitir preliminar" : "Emitir revisão aprovada"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function imprimirRevisao() {
  const raiz = document.documentElement;
  raiz.dataset.imprimir = "revisao";
  const limpar = () => {
    delete raiz.dataset.imprimir;
    window.removeEventListener("afterprint", limpar);
  };
  window.addEventListener("afterprint", limpar);
  window.print();
}

function RevisaoAberta({
  revisao,
  orcamento,
  empresa,
  aoFechar,
}: {
  revisao: RevisaoOrcamento;
  orcamento: FichaDoOrcamento;
  empresa: { id: string; nome: string };
  aoFechar: () => void;
}) {
  const precos = orcamento.pode_ver_precos;
  const cobertura = textoDaCobertura(coberturaDaRevisao(revisao));
  const preliminar = revisao.estado === "preliminar";
  const [baixando, setBaixando] = useState<FormatoDaPlanilha | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function baixar(formato: FormatoDaPlanilha) {
    setBaixando(formato);
    setErro(null);
    try {
      const arquivo = await baixarPlanilhaDaRevisao(empresa.id, orcamento.id, revisao.numero, formato);
      entregarArquivo(arquivo, nomeDaPlanilha(orcamento.codigo, revisao.numero, formato));
    } catch (causa) {
      setErro(mensagem(causa, "Não foi possível baixar a planilha."));
    } finally {
      setBaixando(null);
    }
  }

  return (
    <article
      id="revisao-aberta"
      tabIndex={-1}
      aria-labelledby="titulo-revisao-aberta"
      className={`revisao-aberta ${card} flex flex-col gap-6 p-4 focus-visible:outline-2 focus-visible:outline-ring sm:p-6 print:border-0 print:p-0`}
    >
      <div aria-hidden="true" className="hidden items-end justify-between border-b-2 border-primary pb-2 print:flex">
        <Logo />
        <div className="text-right text-xs leading-tight text-muted">
          <p className="font-semibold text-foreground">{empresa.nome}</p>
          <p>Orçamento {orcamento.codigo}, revisão {revisao.numero}</p>
        </div>
      </div>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="titulo-revisao-aberta" className="titulo-doc text-lg font-bold text-balance">
              {orcamento.titulo}, revisão {revisao.numero}
            </h3>
            <p className={`text-sm font-semibold ${preliminar ? "text-warning" : "text-success"}`}>
              {preliminar ? "Orçamento preliminar: escopo ou preços ainda pendentes" : ROTULOS_DO_ESTADO.aprovada}
            </p>
          </div>
          <div className="no-print flex flex-wrap gap-2">
            <button type="button" onClick={imprimirRevisao} className={botao.secundario}>Imprimir revisão</button>
            <button type="button" onClick={() => void baixar("xlsx")} disabled={baixando !== null} className={botao.secundario}>
              {baixando === "xlsx" ? "Baixando…" : "Baixar XLSX"}
            </button>
            <button type="button" onClick={() => void baixar("csv")} disabled={baixando !== null} className={botao.secundario}>
              {baixando === "csv" ? "Baixando…" : "Baixar CSV"}
            </button>
            <button type="button" onClick={aoFechar} className={botao.fantasma}>Fechar</button>
          </div>
        </div>
        {erro ? <Alerta tom="danger" titulo="Planilha não baixada"><p>{erro}</p></Alerta> : null}

        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
          <Campo rotulo="Orçamento">{orcamento.codigo}{orcamento.cliente ? ` · ${orcamento.cliente}` : ""}</Campo>
          <Campo rotulo="Data-base">{revisao.data_base ? formatarData(revisao.data_base) : <NaoIdentificado />}</Campo>
          <Campo rotulo="Emitida em"><time dateTime={revisao.criada_em}>{formatarData(revisao.criada_em)}</time></Campo>
          <Campo rotulo="Responsável"><Texto valor={revisao.responsavel.nome} /></Campo>
        </dl>
      </header>

      <div className="grid gap-4 md:grid-cols-3 print:grid-cols-3">
        <Bloco titulo="Escopo coberto" texto={revisao.escopo} />
        <Bloco titulo="Exclusões" texto={revisao.exclusoes} />
        <Bloco titulo="Premissas" texto={revisao.premissas} />
      </div>

      {!precos ? (
        <p role="note" className="text-sm text-muted">Valores omitidos: seu perfil não tem permissão para ver preços.</p>
      ) : null}

      {revisao.servicos.length ? (
        <section aria-labelledby="titulo-servicos-revisao" className="flex flex-col gap-3">
          <h4 id="titulo-servicos-revisao" className="text-base font-semibold">Serviços e memória de cálculo</h4>
          <ol className="flex flex-col divide-y divide-border border-y border-border">
            {revisao.servicos.map((s) => (
              <li key={s.codigo} className="py-4">
                <DetalheDoServico servico={s} precos={precos} nivelTitulo={4} />
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {revisao.linhas.length ? (
        <section aria-labelledby="titulo-linhas-revisao" className="flex flex-col gap-3">
          <h4 id="titulo-linhas-revisao" className="text-base font-semibold">Itens do rascunho</h4>
          <TabelaRolavel idRotulo="titulo-linhas-revisao">
            <table className={`w-full ${precos ? "min-w-[36rem]" : "min-w-[20rem]"} text-sm`}>
              <thead className="bg-surface-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-muted">Item</th>
                  <th scope="col" className="px-3 py-2 text-right text-xs font-semibold text-muted">Quantidade</th>
                  {precos ? (
                    <>
                      <th scope="col" className="px-3 py-2 text-right text-xs font-semibold text-muted">Custo unitário</th>
                      <th scope="col" className="px-3 py-2 text-right text-xs font-semibold text-muted">Custo</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {revisao.linhas.map((l) => (
                  <tr key={l.ordem}>
                    <td className="px-3 py-2 wrap-anywhere">{l.descricao}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                      {valorOuPendencia(l.quantidade, (n) => formatarNumeroLivre(n, 4))}
                      {l.unidade ? <span className="text-muted"> {l.unidade}</span> : null}
                    </td>
                    {precos ? (
                      <>
                        <td className="px-3 py-2 text-right tabular-nums">{valorOuPendencia(l.preco_unitario, formatarMoeda)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{valorOuPendencia(l.custo, formatarMoeda)}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TabelaRolavel>
        </section>
      ) : null}

      <section aria-labelledby="titulo-total-revisao" className="flex flex-col gap-3 border-t-2 border-foreground pt-4">
        <h4 id="titulo-total-revisao" className="sr-only">Total da revisão</h4>
        {precos ? (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">{cobertura.titulo}</dt>
              <dd className="text-xl font-semibold tabular-nums">{cobertura.valor ?? <NaoIdentificado />}</dd>
              <dd className={`text-xs ${cobertura.estado === "completo" ? "text-muted" : "text-warning"}`}>{cobertura.detalhe}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">BDI</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {revisao.bdi_pct === null ? <span className="text-base font-normal text-muted">Sem BDI</span> : formatarPct(Number(revisao.bdi_pct), 2)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Preço com BDI</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {revisao.preco_final === null ? <NaoIdentificado /> : formatarMoeda(Number(revisao.preco_final))}
              </dd>
              {revisao.preco_final === null && cobertura.estado !== "completo" ? (
                <dd className="text-xs text-warning">Há itens sem preço: o preço final não é calculado.</dd>
              ) : null}
            </div>
          </dl>
        ) : null}
        {revisao.pendencias.length ? (
          <div className="border-l-4 border-warning bg-warning-bg px-3 py-2 text-sm">
            <p className="font-semibold text-warning">
              {revisao.pendencias.length === 1 ? "1 pendência" : `${revisao.pendencias.length} pendências`}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {revisao.pendencias.map((p, n) => (
                <li key={`${p.tipo}-${n}`} className="wrap-anywhere">{p.mensagem}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted">Sem pendências registradas.</p>
        )}
      </section>

      <footer className="hidden border-t border-border pt-2 text-[9px] leading-snug text-muted print:block">
        Revisão {revisao.numero} do orçamento {orcamento.codigo}, gerada pelo TRAÇO com os valores gravados na emissão. Quantidades vêm das
        regras de medição e das composições indicadas; preços, das fontes indicadas em cada insumo. A validação é do profissional habilitado.
      </footer>
    </article>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted">{rotulo}</dt>
      <dd className="font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}

function Bloco({ titulo, texto }: { titulo: string; texto: string | null }) {
  return (
    <div>
      <h4 className="text-sm font-semibold">{titulo}</h4>
      <p className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere">{texto ?? <span className="text-muted">Não informado.</span>}</p>
    </div>
  );
}
