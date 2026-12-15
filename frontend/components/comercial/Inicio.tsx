"use client";

import { FilePenLine, FileText, Hourglass, ListChecks, Tag, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useSyncExternalStore } from "react";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { LinhaDeCota } from "@/components/guia/LinhaDeCota";
import { PainelMetricas } from "@/components/painel/PainelMetricas";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Alerta, botao, card, NaoIdentificado, SeloSituacao } from "@/components/ui";
import { rotuloStatus, useConsultaAcervo, type OrcamentoDoAcervo, type OrcamentosRecentes } from "@/lib/acervo";
import { LOGIN_BLOQUEADO_NA_EMPRESA } from "@/lib/api";
import { empresaAtiva, sair, useSessao } from "@/lib/armazenamento";
import { ABERTAS, GANHAS, PERDIDAS, prazoMedioDias, taxaConversao } from "@/lib/comercial/metrics";
import { daApi, type PropostaDaApi, type PropostaDetalhada } from "@/lib/comercial/proposal-details";
import { formatarData, formatarMoeda, formatarNumero, formatarPct } from "@/lib/formato";
import { useParametroUrl } from "@/hooks/use-parametro-url";
import type { Painel } from "@/lib/painel";
import { assinarRascunho, lerRascunhoBruto, resumirRascunho, type ResumoDoRascunho } from "@/lib/rascunho-planejar";
import { rotas } from "@/lib/rotas";
import { PainelComercial } from "./PainelComercial";

type Aba = "comercial" | "qualidade";
const ABAS: Aba[] = ["comercial", "qualidade"];

const ETAPAS = ["Pedido", "Rascunho", "Validado", "Enviado", "Decisão"];
const ETAPA_DO_STATUS: Record<string, number> = { rascunho: 1, validado: 2, enviado: 3, aprovado: 4, recusado: 4 };
const DIAS_SEM_RESPOSTA = 7;

const inteiro = (n: number) => formatarNumero(n, 0);
const plural = (n: number, um: string, varios: string) => `${inteiro(n)} ${n === 1 ? um : varios}`;

/** Link claro sobre o herói noite, com foco na cor do texto. */
const linkNoite =
  "inline-flex min-h-10 items-center font-medium text-noite-foreground underline decoration-noite-muted underline-offset-4 hover:decoration-noite-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noite-foreground";
const linkTexto =
  "inline-flex min-h-10 items-center font-medium text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function diasDesde(data: string) {
  const ms = Date.now() - Date.parse(data);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86400000)) : 0;
}

function saudacao(nome: string | undefined) {
  const hora = new Date().getHours();
  const periodo = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiro = nome && !nome.includes("@") ? nome.trim().split(/\s+/)[0] : "";
  return primeiro ? `${periodo}, ${primeiro}.` : `${periodo}.`;
}

export function Inicio() {
  return (
    <Suspense fallback={<p role="status" className="text-muted">Carregando o início…</p>}>
      <InicioInterno />
    </Suspense>
  );
}

type Foco = { titulo: string; texto: string; acao: string; href: string; etapa: number; rotulo: string };

function escolherFoco(rascunho: ResumoDoRascunho | null, orcamentos: OrcamentoDoAcervo[], podeVerPrecos: boolean): Foco | null {
  if (rascunho) {
    return {
      titulo: "Seu pedido no Planejar está esperando você.",
      texto: rascunho.pedido || "Há uma conversa em andamento.",
      acao: "Continuar o pedido",
      href: rotas.projetar(),
      etapa: 0,
      rotulo: "Etapas do pedido em andamento",
    };
  }
  const abertos = orcamentos.filter((o) => o.status === "rascunho" || o.status === "validado");
  const semCusto = podeVerPrecos ? abertos.find((o) => o.itens_sem_custo > 0) : undefined;
  if (semCusto) {
    return {
      titulo: `Falta${semCusto.itens_sem_custo === 1 ? "" : "m"} ${plural(semCusto.itens_sem_custo, "preço", "preços")} em ${semCusto.titulo}.`,
      texto: `Orçamento ${semCusto.codigo}. O resto já está no rascunho.`,
      acao: "Preencher o que falta",
      href: rotas.historico(semCusto.id),
      etapa: ETAPA_DO_STATUS[semCusto.status] ?? 1,
      rotulo: `Etapas do orçamento ${semCusto.codigo}`,
    };
  }
  const rascunhoSalvo = abertos.find((o) => o.status === "rascunho");
  if (rascunhoSalvo) {
    return {
      titulo: `Revise ${rascunhoSalvo.titulo} para validar.`,
      texto: `Orçamento ${rascunhoSalvo.codigo}, criado em ${formatarData(rascunhoSalvo.criado_em)}.`,
      acao: "Abrir o orçamento",
      href: rotas.historico(rascunhoSalvo.id),
      etapa: 1,
      rotulo: `Etapas do orçamento ${rascunhoSalvo.codigo}`,
    };
  }
  const validado = abertos[0];
  if (validado) {
    return {
      titulo: `${validado.titulo} está validado e pronto para enviar.`,
      texto: `Orçamento ${validado.codigo}.`,
      acao: "Abrir o orçamento",
      href: rotas.historico(validado.id),
      etapa: 2,
      rotulo: `Etapas do orçamento ${validado.codigo}`,
    };
  }
  const enviado = orcamentos.find((o) => o.status === "enviado");
  if (enviado) {
    return {
      titulo: `${enviado.titulo} foi enviado. Falta a resposta do cliente.`,
      texto: `Orçamento ${enviado.codigo}, criado há ${plural(diasDesde(enviado.criado_em), "dia", "dias")}.`,
      acao: "Abrir o orçamento",
      href: rotas.historico(enviado.id),
      etapa: 3,
      rotulo: `Etapas do orçamento ${enviado.codigo}`,
    };
  }
  return null;
}

function InicioInterno() {
  const sessao = useSessao();
  const empresa = empresaAtiva(sessao);
  const [abaUrl, definirAba] = useParametroUrl("aba");
  const aba: Aba = ABAS.includes(abaUrl as Aba) ? (abaUrl as Aba) : "comercial";
  const bruto = useSyncExternalStore(assinarRascunho, lerRascunhoBruto, () => null);
  const rascunho = resumirRascunho(bruto, empresa?.id);
  const recentes = useConsultaAcervo<OrcamentosRecentes>(empresa?.id, "/orcamentos?limite=10");
  const painel = useConsultaAcervo<Painel>(empresa?.id, "/painel");
  const propostas = useConsultaAcervo<PropostaDaApi[]>(empresa?.id, "/propostas");

  const orcamentos = recentes && "dados" in recentes ? recentes.dados.orcamentos : [];
  const podeVerPrecos = recentes && "dados" in recentes ? recentes.dados.pode_ver_precos : false;
  const semOrcamentos = Boolean(recentes && "dados" in recentes && orcamentos.length === 0);
  const foco = escolherFoco(rascunho, orcamentos, podeVerPrecos);
  const pendentes = painel && "dados" in painel ? painel.dados.revisao.pendentes : 0;
  const lista = useMemo(() => (propostas && "dados" in propostas ? propostas.dados.map(daApi) : []), [propostas]);
  const ano = useAnoEmNumeros(lista);

  if (!empresa) {
    return (
      <div className="flex flex-col gap-6">
        <title>Início | TRAÇO</title>
        <FraseGuia titulo="Entre numa empresa para ver o início." />
      </div>
    );
  }

  if (recentes && "erro" in recentes && recentes.erro === LOGIN_BLOQUEADO_NA_EMPRESA) {
    return (
      <div className="flex flex-col items-start gap-4">
        <title>Acesso à empresa | TRAÇO</title>
        <FraseGuia titulo="Acesso à empresa bloqueado" />
        <Alerta tom="danger" titulo={recentes.erro} />
        <button type="button" className={botao.primario} onClick={sair}>Entrar com outro método</button>
      </div>
    );
  }

  const aguardando = recentes === null;
  const tarefas = montarTarefas(orcamentos, podeVerPrecos, pendentes);
  const titulo = foco
    ? foco.titulo
    : semOrcamentos
      ? "Comece pelas obras anteriores."
      : aguardando
        ? "Carregando o início."
        : "Nada pendente. Pronto para o próximo orçamento?";
  const texto = foco
    ? foco.texto
    : semOrcamentos
      ? "Esta empresa ainda não tem orçamentos. Os passos abaixo deixam o Planejar pronto para uso."
      : "Os orçamentos em andamento e as tarefas do dia aparecem aqui.";
  const passos = semOrcamentos && !rascunho;
  const temContinuar = Boolean(rascunho || orcamentos.length);

  return (
    <div data-inicio className="flex flex-col gap-10 lg:gap-12">
      <title>Início | TRAÇO</title>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-12 xl:gap-10">
        <section aria-labelledby="titulo" className={`inicio-heroi quadriculado-noite ${ano ? "xl:col-span-8" : "xl:col-span-12"}`}>
          <p className="relative text-sm text-noite-muted wrap-anywhere">
            {saudacao(sessao?.nome)} <span className="sr-only">Empresa </span>
            <span className="text-noite-foreground">{empresa.nome}</span>
          </p>
          <h1 id="titulo" tabIndex={-1} className="relative mt-4 outline-none">
            {titulo}
          </h1>
          <p className="relative mt-3 max-w-[60ch] text-base text-noite-muted">{texto}</p>
          {foco ? (
            <div className="relative mt-8">
              <LinhaDeCota etapas={ETAPAS} atual={foco.etapa} rotulo={foco.rotulo} />
            </div>
          ) : null}
          <div className="relative mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            {foco ? (
              <Link href={foco.href} className={`${botao.sinal} h-12 px-5 text-base`}>{foco.acao}</Link>
            ) : (
              <Link href={rotas.projetar()} className={`${botao.sinal} h-12 px-5 text-base`}>Novo orçamento</Link>
            )}
            {foco || orcamentos.length ? (
              <Link href={rotas.historicos()} className={linkNoite}>
                Ver todos os orçamentos
              </Link>
            ) : null}
          </div>
        </section>

        {ano ? <AnoEmNumeros dados={ano} /> : null}
      </div>

      {passos || tarefas.length || temContinuar ? (
        <div className="grid grid-cols-1 gap-10 xl:grid-cols-12">
          {passos ? (
            <PrimeirosPassos />
          ) : tarefas.length ? (
            <ParaHoje tarefas={tarefas} />
          ) : null}
          <ContinuarDeOndeParou rascunho={rascunho} orcamentos={orcamentos.slice(0, 3)} podeVerPrecos={podeVerPrecos} sozinho={!passos && !tarefas.length} />
        </div>
      ) : null}

      <section aria-labelledby="titulo-detalhes">
        <Tabs value={aba} onValueChange={(valor) => definirAba(valor === "comercial" ? null : valor)} className="gap-8">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 border-b border-border">
            <h2 id="titulo-detalhes" className="pb-3 text-xl">Detalhes da empresa</h2>
            <TabsList variant="line" aria-label="Painéis do início" className="inicio-abas h-auto gap-1 p-0">
              <TabsTrigger value="comercial" className="min-h-11 px-3 text-sm">Comercial</TabsTrigger>
              <TabsTrigger value="qualidade" className="min-h-11 px-3 text-sm">Qualidade do acervo</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="comercial" className="outline-none">
            <PainelComercial />
          </TabsContent>
          <TabsContent value="qualidade" className="flex flex-col gap-8 outline-none">
            <PainelMetricas incorporado />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}

type Tarefa = { chave: string; tipo: "resposta" | "preco" | "revisao"; titulo: string; texto: string; acao: string; href: string; urgente?: boolean };

const ICONE_TAREFA: Record<Tarefa["tipo"], LucideIcon> = { resposta: Hourglass, preco: Tag, revisao: ListChecks };

function montarTarefas(orcamentos: OrcamentoDoAcervo[], podeVerPrecos: boolean, pendentes: number): Tarefa[] {
  const tarefas: Tarefa[] = [];
  for (const o of orcamentos) {
    if (o.status !== "enviado") continue;
    const dias = diasDesde(o.criado_em);
    if (dias < DIAS_SEM_RESPOSTA) continue;
    tarefas.push({
      chave: `resposta-${o.id}`,
      tipo: "resposta",
      titulo: `${o.titulo} foi criado há ${plural(dias, "dia", "dias")}`,
      texto: `Orçamento ${o.codigo}${podeVerPrecos && o.total !== null ? `, ${formatarMoeda(Number(o.total))}` : ""}.`,
      acao: "Ver orçamento",
      href: rotas.historico(o.id),
      urgente: true,
    });
  }
  if (podeVerPrecos) {
    for (const o of orcamentos) {
      if (o.status === "enviado" || o.status === "aprovado" || o.status === "recusado" || o.itens_sem_custo === 0) continue;
      tarefas.push({
        chave: `custo-${o.id}`,
        tipo: "preco",
        titulo: `${o.titulo} tem ${plural(o.itens_sem_custo, "item sem preço", "itens sem preço")}`,
        texto: `Orçamento ${o.codigo}. Sem o preço, o total fica incompleto.`,
        acao: "Preencher preços",
        href: rotas.historico(o.id),
      });
    }
  }
  if (pendentes > 0) {
    tarefas.push({
      chave: "revisao",
      tipo: "revisao",
      titulo: `${plural(pendentes, "linha espera", "linhas esperam")} conferência`,
      texto: "Só linha conferida entra nos orçamentos como referência.",
      acao: "Conferir linhas",
      href: rotas.revisao(),
    });
  }
  return tarefas.slice(0, 5);
}

function ParaHoje({ tarefas }: { tarefas: Tarefa[] }) {
  return (
    <section aria-labelledby="titulo-hoje" className="xl:col-span-7">
      <h2 id="titulo-hoje" className="flex items-baseline gap-3 text-xl">
        Para hoje
        <span className="font-sans text-sm font-normal text-muted">{plural(tarefas.length, "coisa", "coisas")}</span>
      </h2>
      <ul className={`${card} mt-4 divide-y divide-border`}>
        {tarefas.map((t) => {
          const Icone = ICONE_TAREFA[t.tipo];
          return (
            <li key={t.chave} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:px-5">
              <span className={`grid size-10 place-items-center rounded-lg ${t.urgente ? "bg-warning-bg text-warning" : "bg-surface-muted text-primary-text"}`}>
                <Icone aria-hidden="true" className="size-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">
                  {t.titulo}
                  {t.urgente ? <span className="sr-only"> (sem resposta)</span> : null}
                </p>
                <p className="mt-0.5 text-sm text-muted wrap-anywhere">{t.texto}</p>
              </div>
              <Link href={t.href} className={`${botao.pequeno} col-start-2 justify-self-start sm:col-start-3`}>{t.acao}</Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type AnoResumo = {
  atual: number;
  anterior: number | null;
  conv: number | null;
  convAnterior: number | null;
  ganhas: number;
  decididas: number;
  abertas: number;
  total: number;
  prazo: number | null;
  barras: { ano: number; total: number }[];
};

function useAnoEmNumeros(lista: PropostaDetalhada[]): AnoResumo | null {
  return useMemo(() => {
    if (!lista.length) return null;
    const atual = new Date().getFullYear();
    const anos = [...new Set([...lista.map((p) => p.ano), atual])].sort();
    const doAno = lista.filter((p) => p.ano === atual);
    const anterior = anos.filter((a) => a < atual).pop() ?? null;
    const ganhas = doAno.filter((p) => GANHAS.includes(p.status)).length;
    const perdidas = doAno.filter((p) => PERDIDAS.includes(p.status)).length;
    return {
      atual,
      anterior,
      conv: taxaConversao(doAno),
      convAnterior: anterior === null ? null : taxaConversao(lista.filter((p) => p.ano === anterior)),
      ganhas,
      decididas: ganhas + perdidas,
      abertas: doAno.filter((p) => ABERTAS.includes(p.status)).length,
      total: doAno.length,
      prazo: prazoMedioDias(doAno),
      barras: anos.slice(-6).map((a) => ({ ano: a, total: lista.filter((p) => p.ano === a).length })),
    };
  }, [lista]);
}

function AnoEmNumeros({ dados }: { dados: AnoResumo }) {
  const maior = Math.max(...dados.barras.map((b) => b.total), 1);
  const descricao = dados.barras.map((b) => `${b.ano}, ${inteiro(b.total)}`).join(". ");
  const contaConversao =
    dados.conv === null
      ? `nenhuma proposta decidida em ${dados.atual}`
      : `${inteiro(dados.ganhas)} ganhas de ${inteiro(dados.decididas)} decididas${dados.convAnterior !== null ? `; eram ${formatarPct(dados.convAnterior * 100, 0)} em ${dados.anterior}` : ""}`;

  return (
    <section aria-labelledby="titulo-ano" className="flex flex-col gap-5 xl:col-span-4">
      <h2 id="titulo-ano" className="text-xl">Seu ano até agora</h2>
      <dl className="inicio-numeros">
        <Numero valor={inteiro(dados.total)} rotulo={dados.total === 1 ? "proposta" : "propostas"} />
        <Numero valor={inteiro(dados.ganhas)} rotulo={dados.ganhas === 1 ? "virou obra" : "viraram obra"} />
        <Numero valor={inteiro(dados.abertas)} rotulo="ainda em aberto" />
        <Numero valor={dados.conv === null ? null : formatarPct(dados.conv * 100, 0)} rotulo="de conversão" detalhe={contaConversao} />
      </dl>
      <div>
        <p className="text-sm text-muted">Propostas por ano</p>
        <div className="inicio-barras" role="img" aria-label={`Propostas por ano: ${descricao}.`}>
          {dados.barras.map((b, k) => (
            <div key={b.ano} data-atual={b.ano === dados.atual ? "" : undefined}>
              <span>{inteiro(b.total)}</span>
              <i style={{ "--h": `${(b.total / maior) * 100}%`, "--k": k } as React.CSSProperties} />
              <small>{b.ano}</small>
            </div>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted">
        Da solicitação à validação:{" "}
        {dados.prazo === null ? <NaoIdentificado /> : <strong className="font-semibold text-foreground tabular-nums">{plural(dados.prazo, "dia", "dias")}</strong>}
        {dados.prazo === null ? null : " em média."}
      </p>
      <Link href={rotas.inicio("qualidade")} className={`${linkTexto} self-start`}>
        Ver se os dados estão completos
      </Link>
    </section>
  );
}

function Numero({ valor, rotulo, detalhe }: { valor: string | null; rotulo: string; detalhe?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-4">
      <dt className="order-2 text-sm text-muted">
        {rotulo}
        {detalhe ? <span className="block text-xs">{detalhe}</span> : null}
      </dt>
      <dd className="order-1 flex min-h-10 items-end">{valor === null ? <NaoIdentificado /> : <span className="numero-kpi wrap-anywhere">{valor}</span>}</dd>
    </div>
  );
}

function ContinuarDeOndeParou({ rascunho, orcamentos, podeVerPrecos, sozinho }: { rascunho: ResumoDoRascunho | null; orcamentos: OrcamentoDoAcervo[]; podeVerPrecos: boolean; sozinho: boolean }) {
  if (!rascunho && !orcamentos.length) return null;
  const linha = "group flex min-h-14 items-center gap-3 rounded-lg px-2 py-2.5 -mx-2 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <section aria-labelledby="titulo-continuar" className={sozinho ? "xl:col-span-7" : "xl:col-span-5"}>
      <h2 id="titulo-continuar" className="text-xl">Continuar de onde parou</h2>
      <ul className="mt-4 flex flex-col divide-y divide-border border-y border-border">
        {rascunho ? (
          <li>
            <Link href={rotas.projetar()} className={linha}>
              <FilePenLine aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0 text-primary-text" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Rascunho no Planejar</span>
                <span className="block truncate text-sm text-muted">
                  {rascunho.pedido || "Conversa em andamento"}{rascunho.temProjeto ? ". Obras semelhantes já encontradas." : ""}
                </span>
              </span>
              <span className="text-sm font-medium text-primary-text underline-offset-4 group-hover:underline">Continuar</span>
            </Link>
          </li>
        ) : null}
        {orcamentos.map((o) => (
          <li key={o.id}>
            <Link href={rotas.historico(o.id)} className={linha}>
              <FileText aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{o.titulo}</span>
                <span className="block truncate text-sm text-muted tabular-nums">
                  {o.codigo}, {formatarData(o.criado_em)}
                  {podeVerPrecos ? <>, {o.total === null ? "total não identificado" : formatarMoeda(Number(o.total))}</> : null}
                </span>
              </span>
              <SeloSituacao status={o.status} rotulo={rotuloStatus(o.status)} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const PASSOS = [
  { titulo: "Importe obras anteriores", texto: "São a base das referências: cada obra mostra de qual planilha veio.", href: rotas.obras(), acao: "Abrir obras" },
  { titulo: "Cadastre seus fornecedores", texto: "Importe a planilha de fornecedores da empresa.", href: rotas.fornecedores({ importar: true }), acao: "Importar fornecedores" },
  { titulo: "Importe a tabela de preços", texto: "Os preços entram no orçamento depois de revisados.", href: rotas.precos({ importar: true }), acao: "Importar preços" },
  { titulo: "Planeje o primeiro orçamento", texto: "Descreva o pedido por texto, arquivo ou áudio.", href: rotas.projetar(), acao: "Planejar" },
];

function PrimeirosPassos() {
  return (
    <section aria-labelledby="titulo-passos" className="xl:col-span-7">
      <h2 id="titulo-passos" className="text-xl">Primeiros passos</h2>
      <ol className={`${card} mt-4 divide-y divide-border`}>
        {PASSOS.map((passo, i) => (
          <li key={passo.titulo} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:px-5">
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-lg bg-primary-soft font-titulo text-base font-bold text-primary-text tabular-nums">{i + 1}</span>
            <div className="min-w-0">
              <p className="font-semibold">{passo.titulo}</p>
              <p className="mt-0.5 text-sm text-muted">{passo.texto}</p>
            </div>
            <Link href={passo.href} className={`${botao.pequeno} col-start-2 justify-self-start sm:col-start-3`}>{passo.acao}</Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
