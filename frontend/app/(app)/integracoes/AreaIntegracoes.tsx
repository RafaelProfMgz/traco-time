"use client";

import {
  ArrowUpRight, CalendarDays, ChartNoAxesCombined, FolderOpen, Hammer, KeyRound, Mail,
  MessageSquare, Plug, Search, SearchSlash, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { startTransition, useOptimistic, useState } from "react";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { Carregando } from "@/components/historico/comum";
import { PainelLateral } from "@/components/PainelLateral";
import { Alerta, campo, card } from "@/components/ui";
import { useParametrosUrl } from "@/hooks/use-parametro-url";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import {
  agruparPorCategoria, CATEGORIAS, filtrarIntegracoes, situacaoNaTela, useIntegracoes,
  type Categoria, type Integracao, type SituacaoNaTela,
} from "@/lib/integracoes";
import { DetalheDaIntegracao, SOMENTE_LEITURA } from "./DetalheDaIntegracao";

const ROTULOS: Record<SituacaoNaTela, string> = {
  ativa: "Ativa",
  desligada: "Desligada",
  em_desenvolvimento: "Em desenvolvimento",
};

const CORES: Record<SituacaoNaTela, string> = {
  ativa: "border border-success/40 text-success",
  desligada: "border border-border-input bg-surface-muted text-muted",
  em_desenvolvimento: "border border-warning/30 bg-warning-bg text-warning",
};

const ICONES: Record<Categoria, LucideIcon> = {
  acesso: KeyRound,
  arquivos: FolderOpen,
  agenda: CalendarDays,
  email: Mail,
  comunicacao: MessageSquare,
  precos: ChartNoAxesCombined,
  consulta: Search,
  sistemas: Plug,
};

function CartaoIntegracao({ item, href, selecionado }: { item: Integracao; href: string; selecionado: boolean }) {
  const Icone = ICONES[item.categoria];
  const situacao = situacaoNaTela(item);
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={selecionado ? "true" : undefined}
      className={`${card} flex h-full min-w-0 flex-col gap-3 p-4 transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-current:border-primary @md:p-5`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-text">
          <Icone aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${CORES[situacao]}`}>
          {situacao === "em_desenvolvimento"
            ? <Hammer aria-hidden="true" className="size-3.5 shrink-0" />
            : <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />}
          {ROTULOS[situacao]}
        </span>
      </div>
      <div>
        <h3 className="flex items-start justify-between gap-2 font-semibold wrap-anywhere">
          {item.nome}
          <ArrowUpRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted" />
        </h3>
        <p className="text-xs text-muted">{item.fornecedor}</p>
      </div>
      <p className="text-sm leading-relaxed text-muted">{item.resumo}</p>
    </Link>
  );
}

export function AreaIntegracoes() {
  const empresa = empresaAtiva(useSessao())?.id;
  const consulta = useIntegracoes();
  const { parametros, ler, escrever } = useParametrosUrl();
  const [busca, definirBusca] = useOptimistic(ler("busca") ?? "");
  const categoriaNaUrl = ler("categoria");
  const categoria = categoriaNaUrl && Object.hasOwn(CATEGORIAS, categoriaNaUrl) ? categoriaNaUrl : "";
  const situacaoNaUrl = ler("situacao");
  const situacao = situacaoNaUrl && Object.hasOwn(ROTULOS, situacaoNaUrl) ? situacaoNaUrl as SituacaoNaTela : "";
  const selecionado = ler("id");
  const [salvas, definirSalvas] = useState<Record<string, Integracao>>({});

  const dados = consulta && "dados" in consulta ? consulta.dados : null;
  const lista = dados?.integracoes.map((item) => salvas[item.id] ?? item) ?? [];
  const podeGerenciar = dados?.pode_gerenciar ?? false;
  const atual = lista.find((item) => item.id === selecionado);
  const disponiveis = lista.filter((item) => item.situacao === "disponivel").length;
  const grupos = agruparPorCategoria(filtrarIntegracoes(lista, { busca, categoria, situacao }));

  function hrefDaIntegracao(id: string) {
    const novos = new URLSearchParams(parametros.toString());
    novos.set("id", id);
    return `?${novos.toString()}`;
  }

  return (
    <>
      <title>Integrações | TRAÇO</title>
      <FraseGuia titulo="Integrações" texto="Ligue e configure as ferramentas externas que sua empresa usa com o TRAÇO." />

      {!empresa ? <p className="text-sm text-muted">Entre numa empresa para ver as integrações.</p> : null}
      {empresa && !consulta ? <Carregando rotulo="Carregando integrações…" /> : null}
      {consulta && "erro" in consulta ? (
        <Alerta tom="danger" titulo="Integrações indisponíveis">{consulta.erro}</Alerta>
      ) : null}

      {dados ? (
        <div className="@container flex flex-col gap-7">
          <div className="flex flex-col gap-4">
            <p className="text-sm font-medium text-muted">
              {disponiveis} {disponiveis === 1 ? "disponível" : "disponíveis"} · {lista.length - disponiveis} em desenvolvimento
            </p>
            {!podeGerenciar && atual?.situacao !== "disponivel" ? (
              <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{SOMENTE_LEITURA}</p>
            ) : null}
            <section aria-label="Filtros" className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-[2fr_1fr_1fr]">
              <label className="relative flex min-w-0 flex-col gap-1 text-sm font-medium @md:col-span-2 @3xl:col-span-1">
                Buscar integrações
                <Search aria-hidden="true" className="pointer-events-none absolute bottom-3.5 left-3 size-4 text-muted" />
                <input
                  type="search"
                  value={busca}
                  onChange={(e) => {
                    const valor = e.target.value;
                    startTransition(() => {
                      definirBusca(valor);
                      escrever({ busca: valor });
                    });
                  }}
                  placeholder="Nome ou fornecedor"
                  className={`${campo} h-11 pl-9 font-normal`}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                Categoria
                <select value={categoria} onChange={(e) => escrever({ categoria: e.target.value })} className={`${campo} h-11 font-normal`}>
                  <option value="">Todas as categorias</option>
                  {Object.entries(CATEGORIAS).map(([chave, rotulo]) => <option key={chave} value={chave}>{rotulo}</option>)}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                Situação
                <select value={situacao} onChange={(e) => escrever({ situacao: e.target.value })} className={`${campo} h-11 font-normal`}>
                  <option value="">Todas as situações</option>
                  {Object.entries(ROTULOS).map(([chave, rotulo]) => <option key={chave} value={chave}>{rotulo}</option>)}
                </select>
              </label>
            </section>
          </div>

          {grupos.length ? grupos.map(({ categoria, itens }) => (
            <section key={categoria} aria-labelledby={`integracoes-${categoria}`} className="flex flex-col gap-3">
              <h2 id={`integracoes-${categoria}`} className="flex items-center gap-3 text-base font-semibold">
                {CATEGORIAS[categoria]}
                <span aria-hidden="true" className="h-px flex-1 bg-border" />
              </h2>
              <ul className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
                {itens.map((item) => (
                  <li key={item.id} className="min-w-0">
                    <CartaoIntegracao item={item} href={hrefDaIntegracao(item.id)} selecionado={item.id === selecionado} />
                  </li>
                ))}
              </ul>
            </section>
          )) : (
            <p role="status" className={`${card} flex items-center gap-3 p-5 text-sm text-muted`}>
              <SearchSlash aria-hidden="true" className="size-5 shrink-0" />
              Nenhuma integração encontrada.
            </p>
          )}
        </div>
      ) : null}

      {dados && empresa ? (
        <PainelLateral parametro="id" titulo={atual?.nome ?? "Integração"} largura="md">
          {(id) => {
            const item = lista.find((integracao) => integracao.id === id);
            return item ? (
              <DetalheDaIntegracao
                key={item.id}
                empresa={empresa}
                item={item}
                podeGerenciar={podeGerenciar}
                aoSalvar={(salva) => definirSalvas((anteriores) => ({ ...anteriores, [salva.id]: salva }))}
              />
            ) : <p className="text-sm text-muted">Integração não encontrada.</p>;
          }}
        </PainelLateral>
      ) : null}
    </>
  );
}
