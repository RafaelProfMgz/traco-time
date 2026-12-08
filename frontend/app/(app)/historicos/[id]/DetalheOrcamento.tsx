"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import {
  Alerta,
  AvisoHistorico,
  botao,
  campo,
  card,
  NaoIdentificado,
  SeloSituacao,
  Similaridade,
  Texto,
} from "@/components/ui";
import {
  adicionarItemAoOrcamento,
  editarItemDoOrcamento,
  editarOrcamento,
  removerItemDoOrcamento,
  rotuloStatus,
  SITUACOES_DO_ORCAMENTO,
  useConsultaAcervo,
  type EdicaoDoOrcamento,
  type FichaDoOrcamento,
  type SituacaoDoOrcamento,
} from "@/lib/acervo";
import { consultarAcervo } from "@/lib/api";
import { coberturaDasLinhas, textoDaCobertura } from "@/lib/cobertura";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { formatarData } from "@/lib/formato";
import { resumoDaPolitica } from "@/lib/politica-preco";
import { rotas } from "@/lib/rotas";
import { Logo } from "@/components/Logo";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { LinhaDeCota } from "@/components/guia/LinhaDeCota";
import { Skeleton } from "@/components/shadcn/skeleton";
import { OrigemDoPreco } from "./OrigemDoPreco";
import { RevisoesDoOrcamento } from "./RevisoesDoOrcamento";
import { TabelaItens, type Item } from "./TabelaItens";
import "./impressao.css";

const AJUDA_SITUACAO: Record<SituacaoDoOrcamento, string> = {
  rascunho: "Em elaboração, ainda não revisado.",
  validado: "Revisado por uma pessoa da equipe.",
  enviado: "Proposta enviada ao cliente.",
  aprovado: "O cliente aprovou a proposta.",
  recusado: "O cliente recusou a proposta.",
};

const ETAPAS = ["Pedido", "Referências", "Preços", "Revisão", "Envio"];

/** Etapa em que o orçamento está, deduzida só do que a ficha já traz. */
function etapaAtual(orcamento: FichaDoOrcamento, semCusto: number) {
  if (["validado", "enviado", "aprovado", "recusado"].includes(orcamento.status)) return 4;
  if (!orcamento.pedido_texto) return 0;
  if (!orcamento.referencias.length) return 1;
  if (orcamento.pode_ver_precos && semCusto) return 2;
  return 3;
}

/** A frase de abertura diz o que falta para o orçamento avançar. */
function fraseGuia(orcamento: FichaDoOrcamento, semCusto: number, primeiro: Item | undefined) {
  const quem = orcamento.cliente ? `${orcamento.cliente}, orçamento ${orcamento.codigo}.` : `Orçamento ${orcamento.codigo}.`;
  if (orcamento.pode_ver_precos && semCusto && primeiro) {
    return {
      titulo: semCusto === 1 ? `Falta o preço de ${primeiro.descricao}.` : `Faltam os preços de ${semCusto} itens.`,
      texto: `${quem} Sem eles o custo total fica incompleto.`,
    };
  }
  const titulos: Record<string, string> = {
    rascunho: "Falta revisar este orçamento.",
    validado: "Revisado. A proposta pode ir para o cliente.",
    enviado: "Proposta enviada. Falta a resposta do cliente.",
    aprovado: "O cliente aprovou a proposta.",
    recusado: "O cliente recusou a proposta.",
  };
  return { titulo: titulos[orcamento.status] ?? "Orçamento aberto.", texto: quem };
}

/** Cobertura das linhas salvas; o total gravado prevalece, inclusive em orçamentos legados. */
function coberturaDoOrcamento(orcamento: FichaDoOrcamento) {
  const linhas = orcamento.itens.map((item) => ({ quantidade: item.quantidade, custoUnitario: item.custo_unitario }));
  return textoDaCobertura(coberturaDasLinhas(linhas, orcamento.total));
}

function mensagemDeErro(causa: unknown) {
  return causa instanceof Error ? causa.message : "Não foi possível salvar. Tente de novo.";
}

export function DetalheOrcamento() {
  const { id } = useParams<{ id: string }>();
  const empresa = empresaAtiva(useSessao());
  const consulta = useConsultaAcervo<FichaDoOrcamento>(empresa?.id, `/orcamentos/${encodeURIComponent(id)}`);

  if (!empresa) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p>Crie ou escolha uma empresa para ver os orçamentos.</p>
        <Link href="/projetar" className={botao.secundario}>Criar empresa</Link>
      </div>
    );
  }
  if (!consulta) return <Carregando />;
  if ("erro" in consulta) {
    return (
      <Alerta tom="danger" titulo={consulta.ausente ? "Orçamento não encontrado" : "Erro ao consultar o orçamento"}>
        <p>{consulta.erro}</p>
        <Link href={rotas.historicos()} className="font-medium underline">Voltar aos orçamentos</Link>
      </Alerta>
    );
  }

  return <FichaOrcamento key={consulta.dados.id} inicial={consulta.dados} empresa={empresa} />;
}

/** Ficha do orçamento já carregada: visualização, edição e versão de impressão (PDF). */
export function FichaOrcamento({
  inicial,
  empresa,
}: {
  inicial: FichaDoOrcamento;
  empresa: { id: string; nome: string };
}) {
  const [orcamento, setOrcamento] = useState(inicial);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [pedidoDePreco, setPedidoDePreco] = useState<{ id: string } | null>(null);
  const precos = orcamento.pode_ver_precos;
  const semCusto = orcamento.itens.filter((item) => item.custo_unitario === null).length;
  const primeiroSemCusto = precos ? orcamento.itens.find((item) => item.custo_unitario === null) : undefined;
  const selecionado = orcamento.itens.find((item) => item.id === selecionadoId) ?? null;
  const cobertura = coberturaDoOrcamento(orcamento);
  const empresaId = empresa.id;

  /** Executa uma alteração, atualiza a ficha e anuncia o resultado. Devolve se deu certo. */
  async function salvar(acao: () => Promise<FichaDoOrcamento | void>, sucesso: string): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      const ficha = await acao();
      if (ficha) setOrcamento(ficha);
      setAviso(sucesso);
      return true;
    } catch (causa) {
      setErro(mensagemDeErro(causa));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const alterar = (dados: EdicaoDoOrcamento, sucesso: string) =>
    salvar(() => editarOrcamento(empresaId, orcamento.id, dados), sucesso);

  async function removerItem(item: Item) {
    if (!window.confirm(`Remover o item “${item.descricao}”? Esta ação não pode ser desfeita.`)) return;
    await salvar(async () => {
      await removerItemDoOrcamento(empresaId, orcamento.id, item.id);
      // DELETE não devolve corpo: relê a ficha para refletir os itens e o total recalculado.
      return consultarAcervo<FichaDoOrcamento>(empresaId, `/orcamentos/${encodeURIComponent(orcamento.id)}`);
    }, `Item “${item.descricao}” removido.`);
  }

  return (
    <article aria-labelledby="titulo-orcamento" className="documento-orcamento flex flex-col gap-8">
      {/* O título vira o nome sugerido do arquivo PDF. */}
      <title>{`${orcamento.codigo} - ${orcamento.titulo} | TRAÇO`}</title>

      <div aria-hidden="true" className="hidden items-end justify-between border-b-2 border-primary pb-2 print:flex">
        <Logo />
        <div className="text-right text-xs leading-tight text-muted">
          <p className="font-semibold text-foreground">{empresa.nome}</p>
          <p>Orçamento {orcamento.codigo}</p>
          <EmitidoEm />
        </div>
      </div>

      <Cabecalho
        orcamento={orcamento}
        ocupado={ocupado}
        aoAlterar={alterar}
        guia={fraseGuia(orcamento, semCusto, primeiroSemCusto)}
        etapa={etapaAtual(orcamento, semCusto)}
        aoPreencherPreco={primeiroSemCusto ? () => setPedidoDePreco({ id: primeiroSemCusto.id }) : null}
      />

      <div aria-live="polite" className="no-print empty:hidden">
        {aviso ? (
          <p className="rounded-md border-l-4 border-success bg-surface px-3 py-2 text-sm">
            <span className="font-semibold text-success">Salvo.</span> {aviso}
          </p>
        ) : null}
      </div>
      {erro ? (
        <Alerta tom="danger" titulo="Não foi possível salvar">
          <p>{erro}</p>
        </Alerta>
      ) : null}

      <section aria-labelledby="titulo-resumo">
        <h2 id="titulo-resumo" className="sr-only">Resumo</h2>
        <dl className={`${card} grid grid-cols-2 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1 sm:grid-cols-3 ${precos ? "lg:grid-cols-[auto_repeat(4,minmax(0,1fr))] print:grid-cols-4" : "lg:grid-cols-4 print:grid-cols-3"}`}>
          {precos ? (
            <Dado rotulo={cobertura.titulo} destaque>
              {cobertura.valor ?? <NaoIdentificado />}
              <span className={`mt-0.5 block text-xs font-normal ${cobertura.estado === "completo" ? "text-muted" : "text-warning"}`}>
                {cobertura.detalhe}
              </span>
            </Dado>
          ) : null}
          <Dado rotulo="Cliente"><Texto valor={orcamento.cliente} /></Dado>
          <Dado rotulo="Responsável"><Texto valor={orcamento.autor} /></Dado>
          <Dado rotulo="Itens">
            <span className="tabular-nums">{orcamento.itens.length}</span>
          </Dado>
          <Dado rotulo="Itens sem custo" className="print:hidden">
            <span className={`tabular-nums ${semCusto ? "text-warning" : ""}`}>{semCusto}</span>
          </Dado>
        </dl>
        {orcamento.politica_preco ? (
          <p className="mt-2 text-xs text-muted">Ordem das fontes de preço: {resumoDaPolitica(orcamento.politica_preco)}.</p>
        ) : null}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 2xl:grid-cols-[minmax(0,1fr)_clamp(300px,22vw,400px)] 2xl:items-start print:order-2 print:block">
        <section aria-labelledby="titulo-itens" className="secao-itens flex flex-col gap-3">
          <h2 id="titulo-itens" className="flex flex-wrap items-baseline gap-x-3 text-xl font-bold">
            Itens <span className="text-sm font-normal text-muted">{orcamento.itens.length}</span>
            {precos && cobertura.valor !== null ? (
              <span className="ml-auto text-base font-semibold tabular-nums text-foreground">
                <span className={cobertura.estado === "completo" ? "sr-only" : "text-sm font-normal text-muted"}>{cobertura.titulo} </span>
                {cobertura.valor}
              </span>
            ) : null}
          </h2>
          {orcamento.itens.length ? <AvisoHistorico compacto /> : null}
          {precos && semCusto ? (
            <div className="no-print">
            <Alerta tom="warning" titulo={`${semCusto} ${semCusto === 1 ? "item está" : "itens estão"} sem custo unitário`}>
              <p>O custo total desses itens aparece como não identificado e eles ficam fora do subtotal conhecido.</p>
            </Alerta>
            </div>
          ) : null}
          <TabelaItens
            idTitulo="titulo-itens"
            itens={orcamento.itens}
            precos={precos}
            cobertura={cobertura}
            ocupado={ocupado}
            aoEditar={(itemId, dados) =>
              salvar(() => editarItemDoOrcamento(empresaId, orcamento.id, itemId, dados), "Item atualizado.")
            }
            aoRemover={removerItem}
            selecionado={selecionado?.id ?? null}
            aoSelecionar={(id) => setSelecionadoId(id)}
            pedirEdicao={pedidoDePreco}
            aoAdicionar={(dados) =>
              salvar(() => adicionarItemAoOrcamento(empresaId, orcamento.id, dados), `Item “${dados.descricao}” adicionado.`)
            }
          />
        </section>

        <OrigemDoPreco item={selecionado} precos={precos} cobertura={cobertura} />
      </div>

      <RevisoesDoOrcamento orcamento={orcamento} empresa={empresa} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] print:order-1">
        <Pedido orcamento={orcamento} ocupado={ocupado} aoAlterar={alterar} />

        <section aria-labelledby="titulo-referencias" className={`${card} p-4`}>
          <h2 id="titulo-referencias" className="text-base font-semibold">
            Obras de referência <span className="font-normal text-muted">({orcamento.referencias.length})</span>
          </h2>
          {!orcamento.referencias.length ? (
            <p className="mt-2 text-muted">Nenhuma obra de referência foi usada neste orçamento.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {orcamento.referencias.map((obra) => (
                <li key={obra.obra_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <Link href={rotas.obras({ id: obra.obra_id })} className="min-w-0 font-medium text-primary hover:underline">
                    {obra.obra_nome}
                  </Link>
                  {obra.similaridade === null ? (
                    <span className="text-xs text-muted">Similaridade <NaoIdentificado /></span>
                  ) : (
                    <Similaridade valor={Math.round(Number(obra.similaridade) * 100)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <footer className="hidden border-t border-border pt-2 text-[9px] leading-snug text-muted print:order-3 print:block">
        Documento gerado pelo TRAÇO a partir de obras anteriores da {empresa.nome}. Quantidades e custos são
        referências históricas, com a origem de cada valor indicada; não confirmam aplicabilidade à nova obra.
        A validação é do profissional habilitado.
      </footer>
    </article>
  );
}

function Cabecalho({
  orcamento,
  ocupado,
  aoAlterar,
  guia,
  etapa,
  aoPreencherPreco,
}: {
  orcamento: FichaDoOrcamento;
  ocupado: boolean;
  aoAlterar: (dados: EdicaoDoOrcamento, sucesso: string) => Promise<boolean>;
  guia: { titulo: string; texto: string };
  etapa: number;
  aoPreencherPreco: (() => void) | null;
}) {
  const idSituacao = useId();
  const [editandoTitulo, setEditandoTitulo] = useState(false);
  const situacao = orcamento.status as SituacaoDoOrcamento;

  return (
    <header className="flex flex-col gap-6">
      <nav aria-label="Trilha" className="no-print text-xs">
        <ol className="flex flex-wrap items-center gap-1 text-muted">
          <li>
            <Link href={rotas.historicos()} className="inline-flex min-h-6 items-center rounded-sm text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Orçamentos
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="font-mono">{orcamento.codigo}</li>
        </ol>
      </nav>

      <div className="no-print">
        <FraseGuia
          cota={false}
          id="titulo-orcamento"
          titulo={guia.titulo}
          texto={guia.texto}
          acoes={
            <>
              {aoPreencherPreco ? (
                <button type="button" onClick={aoPreencherPreco} disabled={ocupado} className={botao.primario}>
                  Preencher o preço
                </button>
              ) : null}
              <button type="button" onClick={() => window.print()} className={aoPreencherPreco ? botao.secundario : botao.primario}>
                Exportar PDF
              </button>
              <Compartilhar orcamento={orcamento} />
            </>
          }
        />
      </div>

      <div className="no-print">
        <LinhaDeCota etapas={ETAPAS} atual={etapa} rotulo={`Etapas do orçamento ${orcamento.codigo}`} />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 border-t border-border pt-5 print:border-0 print:pt-0">
        <div className="flex min-w-0 basis-full flex-col gap-2 md:flex-1 md:basis-0">
          {editandoTitulo ? (
            <FormTitulo
              atual={orcamento.titulo}
              ocupado={ocupado}
              aoCancelar={() => setEditandoTitulo(false)}
              aoSalvar={async (titulo) => {
                if (await aoAlterar({ titulo }, "Título atualizado.")) setEditandoTitulo(false);
              }}
            />
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="titulo-doc text-xl font-bold text-balance">{orcamento.titulo}</p>
              <button
                type="button"
                onClick={() => setEditandoTitulo(true)}
                disabled={ocupado}
                className={`${botao.fantasma} no-print`}
                aria-label="Editar título do orçamento"
              >
                Editar título
              </button>
            </div>
          )}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <SeloSituacao status={orcamento.status} rotulo={rotuloStatus(orcamento.status)} />
            <span className="font-mono text-xs text-foreground">{orcamento.codigo}</span>
            <span>
              Criado em <time dateTime={orcamento.criado_em}>{formatarData(orcamento.criado_em)}</time>
            </span>
          </p>
        </div>

        <div className="no-print flex w-full flex-col gap-1 md:w-auto">
          <label htmlFor={idSituacao} className="text-xs font-medium">Situação</label>
          <select
            id={idSituacao}
            value={situacao}
            disabled={ocupado}
            aria-describedby={`${idSituacao}-ajuda`}
            onChange={(e) => {
              const nova = e.target.value as SituacaoDoOrcamento;
              void aoAlterar({ status: nova }, `Situação alterada para ${rotuloStatus(nova)}.`);
            }}
            className={`${campo} h-10 w-full md:min-w-40`}
          >
            {SITUACOES_DO_ORCAMENTO.map((s) => (
              <option key={s} value={s}>{rotuloStatus(s)}</option>
            ))}
          </select>
          <span id={`${idSituacao}-ajuda`} className="text-xs text-muted">{AJUDA_SITUACAO[situacao]}</span>
        </div>
      </div>
    </header>
  );
}

function resumoTexto(orcamento: FichaDoOrcamento) {
  const linhas = [`${orcamento.codigo} - ${orcamento.titulo}`];
  if (orcamento.cliente) linhas.push(`Cliente: ${orcamento.cliente}`);
  linhas.push(`Itens: ${orcamento.itens.length}`);
  if (orcamento.pode_ver_precos) {
    linhas.push(coberturaDoOrcamento(orcamento).completo.replace(/\u00a0/g, " "));
  }
  linhas.push(`Situação: ${rotuloStatus(orcamento.status)}`);
  linhas.push(window.location.href);
  return linhas.join("\n");
}

function Compartilhar({ orcamento }: { orcamento: FichaDoOrcamento }) {
  const [copiado, setCopiado] = useState(false);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(resumoTexto(orcamento));
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 2500);
    } catch {
      setCopiado(false);
    }
  }

  function enviarPorEmail() {
    const assunto = encodeURIComponent(`Orçamento ${orcamento.codigo} - ${orcamento.titulo}`);
    const corpo = encodeURIComponent(resumoTexto(orcamento));
    window.location.href = `mailto:?subject=${assunto}&body=${corpo}`;
  }

  return (
    <>
      <button type="button" onClick={copiar} className={botao.secundario}>
        {copiado ? "Resumo copiado" : "Copiar resumo"}
      </button>
      <button type="button" onClick={enviarPorEmail} className={botao.secundario}>
        Enviar por e-mail
      </button>
      <span role="status" className="sr-only">{copiado ? "Resumo copiado para a área de transferência." : ""}</span>
    </>
  );
}

function FormTitulo({
  atual,
  ocupado,
  aoCancelar,
  aoSalvar,
}: {
  atual: string;
  ocupado: boolean;
  aoCancelar: () => void;
  aoSalvar: (titulo: string) => Promise<void>;
}) {
  const id = useId();
  const [titulo, setTitulo] = useState(atual);
  const [erro, setErro] = useState<string | null>(null);

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return setErro("Informe o título.");
    if (titulo.trim() === atual) return aoCancelar();
    void aoSalvar(titulo.trim());
  }

  return (
    <form onSubmit={enviar} onKeyDown={(e) => e.key === "Escape" && aoCancelar()} className="flex flex-col gap-1" noValidate>
      <label htmlFor={id} className="text-xs font-medium">Título do orçamento</label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          autoFocus
          value={titulo}
          maxLength={200}
          onChange={(e) => setTitulo(e.target.value)}
          aria-invalid={Boolean(erro)}
          aria-describedby={erro ? `${id}-erro` : undefined}
          className={`${campo} h-10 min-w-0 flex-1 text-lg font-semibold`}
        />
        <button type="submit" disabled={ocupado} className={botao.primario}>{ocupado ? "Salvando…" : "Salvar"}</button>
        <button type="button" onClick={aoCancelar} disabled={ocupado} className={botao.secundario}>Cancelar</button>
      </div>
      {erro ? <span id={`${id}-erro`} className="text-xs text-danger">{erro}</span> : null}
    </form>
  );
}

function Pedido({
  orcamento,
  ocupado,
  aoAlterar,
}: {
  orcamento: FichaDoOrcamento;
  ocupado: boolean;
  aoAlterar: (dados: EdicaoDoOrcamento, sucesso: string) => Promise<boolean>;
}) {
  const id = useId();
  const [editando, setEditando] = useState(false);
  const [pedido, setPedido] = useState("");
  const [observacao, setObservacao] = useState("");

  function abrir() {
    setPedido(orcamento.pedido_texto ?? "");
    setObservacao(orcamento.observacao ?? "");
    setEditando(true);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const ok = await aoAlterar({ pedido_texto: pedido, observacao }, "Pedido e observações atualizados.");
    if (ok) setEditando(false);
  }

  return (
    <section aria-labelledby={`${id}-titulo`} className={`${card} flex flex-col gap-4 p-4`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-titulo`} className="text-base font-semibold">Pedido do cliente</h2>
        {!editando ? (
          <button type="button" onClick={abrir} disabled={ocupado} className={`${botao.fantasma} no-print`} aria-label="Editar pedido e observações">
            Editar
          </button>
        ) : null}
      </div>

      {editando ? (
        <form onSubmit={enviar} onKeyDown={(e) => e.key === "Escape" && setEditando(false)} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-pedido`} className="text-xs font-medium">Pedido</label>
            <textarea
              id={`${id}-pedido`}
              autoFocus
              rows={6}
              value={pedido}
              maxLength={20000}
              onChange={(e) => setPedido(e.target.value)}
              className={`${campo} py-2 leading-relaxed`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-obs`} className="text-xs font-medium">Observações internas (opcional)</label>
            <textarea
              id={`${id}-obs`}
              rows={3}
              value={observacao}
              maxLength={5000}
              onChange={(e) => setObservacao(e.target.value)}
              className={`${campo} py-2 leading-relaxed`}
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={ocupado} className={botao.primario}>{ocupado ? "Salvando…" : "Salvar"}</button>
            <button type="button" onClick={() => setEditando(false)} disabled={ocupado} className={botao.secundario}>
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="max-w-prose leading-relaxed whitespace-pre-wrap">
            {orcamento.pedido_texto ?? <NaoIdentificado />}
          </div>
          {/* Observações são internas: não saem no PDF enviado ao cliente. */}
          <div className="no-print">
            <h3 className="text-xs font-medium text-muted">Observações internas</h3>
            <p className="mt-1 max-w-prose whitespace-pre-wrap">
              {orcamento.observacao ?? <span className="text-muted">Nenhuma observação.</span>}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

/** Data de emissão do PDF: lida no momento da impressão, não no carregamento da página. */
function EmitidoEm() {
  const [agora, setAgora] = useState<string | null>(null);
  useEffect(() => {
    const marcar = () => setAgora(new Date().toISOString());
    window.addEventListener("beforeprint", marcar);
    return () => window.removeEventListener("beforeprint", marcar);
  }, []);
  return agora ? <p>Emitido em {formatarData(agora)}</p> : null;
}

function Dado({
  rotulo,
  destaque,
  className = "",
  children,
}: {
  rotulo: string;
  destaque?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1 border-b border-border p-4 last:border-b-0 sm:border-b-0 ${className}`}>
      <dt className="text-xs text-muted">{rotulo}</dt>
      <dd className={destaque ? "numero-kpi text-[2rem]" : "font-medium"}>{children}</dd>
    </div>
  );
}

function Carregando() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-8">
      <span className="sr-only">Carregando orçamento…</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-3 w-32 rounded" />
        <Skeleton className="h-8 w-2/3 rounded" />
        <Skeleton className="h-4 w-64 rounded" />
      </div>
      <Skeleton className={`${card} h-20`} />
      <div aria-hidden="true" className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Skeleton className={`${card} h-40`} />
        <Skeleton className={`${card} h-40`} />
      </div>
      <Skeleton className={`${card} h-64`} />
    </div>
  );
}
