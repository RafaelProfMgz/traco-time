"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { Esqueleto } from "@/components/guia/Esqueleto";
import { Alerta, botao, campo, card, NaoIdentificado, SeloSituacao } from "@/components/ui";
import { rotas } from "@/lib/rotas";
import { rotuloStatus, useConsultaAcervo, type OrcamentoDoAcervo, type OrcamentosRecentes } from "@/lib/acervo";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { coberturaDosContadores, textoDaCobertura } from "@/lib/cobertura";
import { formatarData, formatarNumero } from "@/lib/formato";

const POR_GRUPO = 10;
const SITUACOES = ["rascunho", "validado", "enviado", "aprovado", "recusado"] as const;

const ETAPAS = ["Rascunho", "Validado", "Enviado", "Fechado"];
const ETAPA_DA_SITUACAO: Record<string, number> = { rascunho: 0, validado: 1, enviado: 2, aprovado: 3, recusado: 3 };

const GRUPOS: { chave: string; titulo: string; situacoes: readonly string[] }[] = [
  { chave: "voce", titulo: "Precisam de você", situacoes: ["rascunho", "validado"] },
  { chave: "cliente", titulo: "Esperando o cliente", situacoes: ["enviado"] },
  { chave: "fechados", titulo: "Fechados", situacoes: ["aprovado", "recusado"] },
];

type Ordem = "recentes" | "antigos" | "maior-total" | "titulo";
const ORDENS: { valor: Ordem; rotulo: string }[] = [
  { valor: "recentes", rotulo: "Mais recentes" },
  { valor: "antigos", rotulo: "Mais antigos" },
  { valor: "maior-total", rotulo: "Maior total" },
  { valor: "titulo", rotulo: "Título (A–Z)" },
];

const numero = (valor: string | null) => (valor === null ? null : Number(valor));

function normalizar(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
}

function ordenar(lista: OrcamentoDoAcervo[], ordem: Ordem) {
  const copia = [...lista];
  if (ordem === "antigos") return copia.sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  if (ordem === "titulo") return copia.sort((a, b) => a.titulo.localeCompare(b.titulo, "pt-BR"));
  if (ordem === "maior-total") {
    // Sem total (custo incompleto) vai para o fim: não é zero, é não identificado.
    return copia.sort((a, b) => (numero(b.total) ?? -Infinity) - (numero(a.total) ?? -Infinity));
  }
  return copia.sort((a, b) => b.criado_em.localeCompare(a.criado_em));
}

export default function Historicos() {
  const empresa = empresaAtiva(useSessao());
  const orcamentos = useConsultaAcervo<OrcamentosRecentes>(empresa?.id, "/orcamentos?limite=500");
  const lista = orcamentos && !("erro" in orcamentos) ? orcamentos.dados.orcamentos : null;
  const esperam = lista ? lista.filter((o) => o.status === "rascunho" || o.status === "validado").length : 0;

  const frase = !lista
    ? null
    : lista.length === 0
      ? "Nenhum orçamento ainda."
      : esperam === 0
        ? "Nenhum orçamento espera por você."
        : `${formatarNumero(esperam, 0)} ${esperam === 1 ? "orçamento espera" : "orçamentos esperam"} por você.`;

  return (
    <div className="flex flex-col gap-8">
      <title>Orçamentos | TRAÇO</title>
      <FraseGuia
        titulo="Orçamentos"
        texto={empresa ? <>{frase ? `${frase} ` : ""}Organizados pelo que falta fazer em cada um, em <strong className="font-medium text-foreground">{empresa.nome}</strong>.</> : "Selecione uma empresa para consultar seus históricos."}
        acoes={
          <Link href={rotas.projetar()} className={botao.primario}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Novo orçamento
          </Link>
        }
      />

      {!empresa ? null : !orcamentos ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Carregando orçamentos…</span>
          <Esqueleto className="h-24 w-full max-w-xl rounded-lg" />
          <Esqueleto className="h-24 w-full max-w-xl rounded-lg" />
        </div>
      ) : "erro" in orcamentos ? (
        <Alerta tom="danger" titulo="Orçamentos indisponíveis">{orcamentos.erro}</Alerta>
      ) : orcamentos.dados.orcamentos.length === 0 ? (
        <section className={`${card} flex flex-col items-start gap-3 border-dashed p-8`}>
          <h2 className="text-xl font-semibold">Nenhum orçamento ainda</h2>
          <p className="max-w-prose text-muted">
            Em <strong className="font-medium text-foreground">Planejar</strong>, descreva o pedido do cliente: o TRAÇO
            encontra obras semelhantes no acervo e sugere os materiais para o primeiro orçamento.
          </p>
          <Link href={rotas.projetar()} className={botao.primario}>Planejar o primeiro orçamento</Link>
        </section>
      ) : (
        <ListaDeOrcamentos lista={orcamentos.dados.orcamentos} podeVerPrecos={orcamentos.dados.pode_ver_precos} />
      )}
    </div>
  );
}

function ListaDeOrcamentos({ lista, podeVerPrecos }: { lista: OrcamentoDoAcervo[]; podeVerPrecos: boolean }) {
  const idBusca = useId();
  const idOrdem = useId();
  const idSituacao = useId();
  const [situacao, setSituacao] = useState("");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<Ordem>("recentes");
  const [quantos, setQuantos] = useState<Record<string, number>>({});

  const filtrados = useMemo(() => {
    const termo = normalizar(busca.trim());
    const encontrados = lista.filter((o) =>
      (!situacao || o.status === situacao) && (!termo || normalizar([o.titulo, o.codigo, o.cliente ?? "", o.autor ?? ""].join(" ")).includes(termo)),
    );
    return ordenar(encontrados, ordem);
  }, [lista, busca, situacao, ordem]);

  const contagem = useMemo(() => {
    const c = new Map<string, number>();
    for (const o of lista) c.set(o.status, (c.get(o.status) ?? 0) + 1);
    return c;
  }, [lista]);
  const filtrando = Boolean(busca.trim() || situacao);
  const limpar = () => { setBusca(""); setSituacao(""); setQuantos({}); };

  const grupos = GRUPOS.map((g) => ({ ...g, itens: filtrados.filter((o) => g.situacoes.includes(o.status)) }));
  const outros = filtrados.filter((o) => !GRUPOS.some((g) => g.situacoes.includes(o.status)));
  if (outros.length) grupos.push({ chave: "outros", titulo: "Outros", situacoes: [], itens: outros });
  const visiveis = grupos.filter((g) => g.itens.length > 0);
  const totalOrcamentos = `${formatarNumero(lista.length, 0)} ${lista.length === 1 ? "orçamento" : "orçamentos"}`;

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div role="search" className="relative w-full max-w-lg">
          <label htmlFor={idBusca} className="sr-only">Buscar orçamento</label>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input
            id={idBusca}
            type="search"
            value={busca}
            onChange={(e) => { setBusca(e.target.value); setQuantos({}); }}
            placeholder="Cliente, obra, código ou autor"
            className={`${campo} h-11 w-full pl-9`}
          />
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={idSituacao} className="text-sm text-muted">Situação</label>
          <select id={idSituacao} value={situacao} onChange={(e) => { setSituacao(e.target.value); setQuantos({}); }} className={`${campo} h-11 sm:w-40`}>
            <option value="">Todas</option>
            {SITUACOES.filter((st) => contagem.get(st)).map((st) => (
              <option key={st} value={st}>{rotuloStatus(st)} ({contagem.get(st)})</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={idOrdem} className="text-sm text-muted">Ordenar por</label>
          <select id={idOrdem} value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)} className={`${campo} h-11 sm:w-44`}>
            {ORDENS.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
          </select>
        </div>
      </div>

      <p role="status" aria-live="polite" className="-mt-4 text-sm text-muted">
        {filtrados.length === lista.length
          ? totalOrcamentos
          : `${formatarNumero(filtrados.length, 0)} de ${totalOrcamentos}`}
        {filtrando ? (
          <button type="button" onClick={limpar} className={`${botao.fantasma} ml-2 min-h-11`}>Limpar filtros</button>
        ) : null}
      </p>

      {filtrados.length === 0 ? (
        <div className={`${card} flex flex-col items-start gap-2 p-6`}>
          <p className="font-semibold">Nenhum orçamento com esses filtros</p>
          <p className="text-muted">Mude a busca ou a situação.</p>
          <button type="button" onClick={limpar} className={botao.secundario}>Limpar filtros</button>
        </div>
      ) : (
        visiveis.map((g) => {
          const limite = quantos[g.chave] ?? POR_GRUPO;
          const restam = g.itens.length - limite;
          const idTitulo = `grupo-${g.chave}`;
          return (
            <section key={g.chave} aria-labelledby={idTitulo} className="flex flex-col gap-3">
              <h2 id={idTitulo} className="flex items-baseline gap-2.5 text-lg font-bold">
                {g.titulo}
                <span className="text-sm font-medium text-muted tabular-nums">{g.itens.length}</span>
              </h2>
              <ul aria-label={`Orçamentos da empresa: ${g.titulo.toLocaleLowerCase("pt-BR")}`} className={`${card} divide-y divide-border`}>
                {g.itens.slice(0, limite).map((o) => (
                  <Linha key={o.id} o={o} podeVerPrecos={podeVerPrecos} />
                ))}
              </ul>
              {restam > 0 ? (
                <button type="button" onClick={() => setQuantos((q) => ({ ...q, [g.chave]: limite + POR_GRUPO }))} className={`${botao.secundario} min-h-11 self-start`}>
                  {restam > POR_GRUPO ? `Mostrar mais ${POR_GRUPO} (restam ${restam})` : `Mostrar os últimos ${restam}`}
                </button>
              ) : null}
            </section>
          );
        })
      )}
    </>
  );
}

function Linha({ o, podeVerPrecos }: { o: OrcamentoDoAcervo; podeVerPrecos: boolean }) {
  const cobertura = textoDaCobertura(coberturaDosContadores(o.n_itens, o.itens_sem_custo, o.total));
  return (
    <li className="group relative grid gap-x-6 gap-y-2 p-4 transition-colors duration-150 ease-out first:rounded-t-lg last:rounded-b-lg focus-within:ring-2 focus-within:ring-ring hover:bg-surface-muted md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center">
      <div className="min-w-0">
        <p className="truncate text-lg leading-snug font-semibold">
          {o.cliente ?? <span className="text-muted">Cliente não informado</span>}
        </p>
        <Link
          href={rotas.historico(o.id)}
          className="mt-0.5 block min-h-6 truncate rounded-sm text-primary after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none"
        >
          {o.titulo}
        </Link>
        <p className="mt-1 text-xs text-muted">
          <span className="font-mono">{o.codigo}</span>, <time dateTime={o.criado_em}>{formatarData(o.criado_em)}</time>,{" "}
          <span className="tabular-nums">{o.n_itens}</span> {o.n_itens === 1 ? "item" : "itens"}
          {o.itens_sem_custo ? <span className="text-warning">, {o.itens_sem_custo} sem custo</span> : null}
          {o.autor ? <>, {o.autor}</> : null}
        </p>
      </div>
      <MiniTrilho status={o.status} />
      <div className="flex items-center justify-between gap-4 md:flex-col md:items-end md:justify-center md:gap-1">
        <SeloSituacao status={o.status} rotulo={rotuloStatus(o.status)} />
        {podeVerPrecos ? (
          <p className="text-lg font-semibold tabular-nums">
            {cobertura.estado === "completo" ? null : (
              <span className="block text-xs font-normal text-warning">{cobertura.titulo}</span>
            )}
            {cobertura.valor ?? <NaoIdentificado />}
            <span className="sr-only">{`, ${cobertura.estado === "completo" ? `${cobertura.titulo.toLocaleLowerCase("pt-BR")}, ` : ""}${cobertura.detalhe}`}</span>
          </p>
        ) : null}
      </div>
    </li>
  );
}

function MiniTrilho({ status }: { status: string }) {
  const atual = ETAPA_DA_SITUACAO[status];
  if (atual === undefined) return null;
  const fechado = atual === ETAPAS.length - 1;
  return (
    <span role="img" aria-label={`Etapa ${atual + 1} de ${ETAPAS.length}: ${ETAPAS[atual]}`} className="flex w-28 items-center">
      {ETAPAS.map((etapa, i) => {
        const feito = i < atual || (fechado && i === atual);
        const aqui = i === atual && !fechado;
        return (
          <i
            key={etapa}
            aria-hidden="true"
            className={`relative h-[3px] flex-1 ${i < atual ? "bg-primary" : "bg-border"} after:absolute after:-top-[3px] after:-right-1 after:size-[9px] after:rounded-full after:border-[1.5px] after:content-[''] ${feito ? "after:border-primary after:bg-primary" : aqui ? "after:border-foreground after:bg-accent" : "after:border-border-input after:bg-surface"}`}
          />
        );
      })}
    </span>
  );
}
