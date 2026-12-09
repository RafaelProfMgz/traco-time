"use client";

import { ArrowDown, MessageSquarePlus, PanelRightOpen, Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState, type MouseEvent } from "react";
import { CampoPedido } from "@/components/CampoPedido";
import { TextoDaIa } from "@/components/TextoDaIa";
import { BarrasDoLogo } from "@/components/guia/BarrasDoLogo";
import { Esqueleto } from "@/components/guia/Esqueleto";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { LinhaDeCota } from "@/components/guia/LinhaDeCota";
import { Alerta, botao } from "@/components/ui";
import { useParametrosUrl } from "@/hooks/use-parametro-url";
import { consultarAcervo } from "@/lib/api";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { formatarNumero } from "@/lib/formato";
import { CHAVE_SESSAO } from "@/lib/rascunho-planejar";
import { rotas } from "@/lib/rotas";
import { agregarMateriais } from "@/lib/materiais";
import type { Painel } from "@/lib/painel";
import { referenciasParaSalvar, ROTULOS_DA_BASE, textoDasCorrecoes } from "@/lib/pedido";
import { atualizarSeMaisRecente, type Respostas } from "@/lib/refinamento";
import { guardarServicosDoOrcamento } from "@/lib/revisoes";
import {
  ErroPedido,
  FORMATOS_ACEITOS,
  MAXIMO_ANEXOS,
  planejar,
  refinarPlanejamento,
  revisarPlanejamento,
  salvarOrcamento,
  TAMANHO_MAXIMO,
  textoDasRespostas,
} from "@/lib/servico";
import type { BaseDaBusca, CorrecoesDoPedido, ItemOrcamento, ResultadoPlanejamento } from "@/lib/tipos";
import { MedidasDoPedido } from "./MedidasDoPedido";
import { AvisoDeFontes, ObrasParecidas } from "./ObrasParecidas";
import { PerguntasDoPedido } from "./PerguntasDoPedido";
import { SeletorDeBase } from "./SeletorDeBase";
import { PainelDoProjeto, REFERENCIAS_PADRAO, useTelaLarga, type DadosDoProjeto } from "./PainelDoProjeto";

const ETAPAS = ["Pedido", "O que falta", "Referências", "Proposta", "Enviada"];

function plural(n: number, singular: string, plural: string) {
  return `${n} ${n === 1 ? singular : plural}`;
}

function fraseDoTurno(turno: Turno | undefined) {
  if (!turno) return { titulo: "Conte qual obra o cliente quer.", texto: "Descreva o pedido por texto, arquivo ou áudio. O TRAÇO acha o que falta e as obras parecidas; você revisa e ajusta antes de salvar." };
  if (turno.tipo === "processando") return { titulo: "Procurando obras parecidas…", texto: "Lendo o pedido e comparando com o acervo." };
  if (turno.tipo === "erro") return { titulo: "Não consegui ler esse pedido.", texto: "Corrija ou complete o pedido abaixo e tente de novo." };
  const { semelhantes, lacunas, fontesIndisponiveis = [] } = turno.resultado;
  const achou = semelhantes.length
    ? `Achamos ${plural(semelhantes.length, "obra parecida", "obras parecidas")}.`
    : fontesIndisponiveis.length
      ? "A busca não terminou."
      : "Não achamos obras parecidas.";
  return {
    titulo: lacunas.length ? `${achou} ${lacunas.length === 1 ? "Falta 1 dado" : `Faltam ${lacunas.length} dados`} do cliente.` : achou,
    texto: "Marque as referências no painel do projeto e monte o orçamento.",
  };
}

/** O que fazer depois da resposta: fica fixo acima do campo, fora do histórico que rola. */
function proximoPasso(turno: Turno | undefined) {
  if (turno?.tipo !== "pronto") return null;
  const { lacunas, revisao, semelhantes } = turno.resultado;
  const montar = semelhantes.length ? "monte o orçamento com as referências" : "monte o orçamento pelos serviços";
  if (revisao) return { texto: `Confira as medidas do pedido ou ${montar}.`, ancora: "Conferir medidas" };
  if (lacunas.length) {
    const faltam = lacunas.length === 1 ? "o dado que falta" : `os ${lacunas.length} dados que faltam`;
    return { texto: `Responda ${faltam} ou ${montar}.`, ancora: "Ver perguntas" };
  }
  const texto = semelhantes.length ? "Revise as obras parecidas e monte o orçamento." : "Monte o orçamento pelos serviços do pedido.";
  return { texto, ancora: null };
}

const EXEMPLOS = [
  "Unidade de beneficiamento de grãos em Lucas do Rio Verde/MT, com 5.000 m² e capacidade de 60 mil toneladas.",
  "Barracão industrial de 2.200 m² no Mato Grosso do Sul.",
  "Galpão de classificação com 4.000 m² no Paraná, fundação em sapata isolada.",
];

/** `restaurado`: veio do armazenamento ao recarregar; os arquivos anexados não voltam com ele. */
type Turno = { id: string; pedido: string; anexos: string[]; restaurado?: boolean } & (
  | { tipo: "processando" }
  | { tipo: "erro"; mensagem: string; lacunas: string[] }
  | ({ tipo: "pronto" } & DadosDoProjeto)
);

type TurnoSalvo = Omit<Extract<Turno, { tipo: "pronto" }>, "selecionadas"> & { selecionadas: string[] };

const novoId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function salvarSessao(empresa: string, turnos: Turno[], texto: string) {
  try {
    const util = turnos.filter((t) => t.tipo !== "processando").map((t) =>
      t.tipo === "pronto" ? { ...t, restaurado: undefined, selecionadas: [...t.selecionadas] } : { ...t, restaurado: undefined },
    );
    if (!util.length && !texto) sessionStorage.removeItem(CHAVE_SESSAO);
    else sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify({ empresa, turnos: util, texto }));
  } catch {
    // Armazenamento cheio ou indisponível: a conversa só não sobrevive ao recarregar.
  }
}

/** A conversa salva é da empresa que a criou: de outra empresa (ou sem empresa) não é restaurada. */
function lerSessao(empresa: string): { turnos: Turno[]; texto: string } | null {
  try {
    const bruto = sessionStorage.getItem(CHAVE_SESSAO);
    if (!bruto) return null;
    const dados = JSON.parse(bruto) as { empresa?: string; turnos: (Turno | TurnoSalvo)[]; texto: string };
    if (dados.empresa !== empresa) return null;
    const turnos = dados.turnos.map((t) => ({
      ...t,
      id: t.id ?? novoId(),
      restaurado: true,
      ...(t.tipo === "pronto" ? { selecionadas: new Set(t.selecionadas) } : {}),
    })) as Turno[];
    return { turnos, texto: dados.texto ?? "" };
  } catch {
    return null;
  }
}

/** Nomes dos anexos do pedido que abriu a conversa, para descrever a evidência de cada medida. */
function turnoComAnexos(turnos: Turno[], ate: number) {
  for (let i = ate; i >= 0; i--) if (turnos[i].anexos.length) return turnos[i].anexos;
  return [];
}

function temAjustesNaoSalvos(turnos: Turno[]) {
  return turnos.some((t) =>
    t.tipo === "pronto" &&
    (Object.keys(t.rascunho.ajustes).length > 0 || Boolean(t.rascunho.servicos) || t.rascunho.nome !== rascunhoInicial(t.resultado).nome),
  );
}

function rascunhoInicial({ chaves }: ResultadoPlanejamento) {
  const nome = `${chaves.tipologia ?? "Obra"}${chaves.cidade ? ` ${chaves.cidade}` : ""}${chaves.uf ? `/${chaves.uf}` : ""}${chaves.area ? ` ${formatarNumero(chaves.area, 0)} m²` : ""}`;
  return { nome, ajustes: {} };
}

export default function Projetar() {
  const [chat, setChat] = useState(0);
  const empresa = empresaAtiva(useSessao());

  return (
    <Suspense fallback={<p role="status" className="text-muted">Carregando o Planejar…</p>}>
      <ConversaDoProjeto
        key={`${empresa?.id ?? ""}:${chat}`}
        focarPedido={chat > 0}
        aoCriarChat={() => setChat((atual) => atual + 1)}
      />
    </Suspense>
  );
}

function ConversaDoProjeto({ focarPedido, aoCriarChat }: {
  focarPedido: boolean;
  aoCriarChat: () => void;
}) {
  const router = useRouter();
  const empresa = empresaAtiva(useSessao());
  const [texto, setTexto] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const { ler, escrever } = useParametrosUrl();
  const indicePainel = Number(ler("projeto"));
  const painel = ler("projeto") !== null && Number.isInteger(indicePainel) ? { indice: indicePainel, aberto: true } : null;
  const [salvando, setSalvando] = useState(false);
  const [restaurado, setRestaurado] = useState(false);
  const [base, setBase] = useState<BaseDaBusca>("minhas");
  const [semObras, setSemObras] = useState(false);
  const emAndamento = useRef(false);
  const conversa = useRef<HTMLDivElement>(null);
  const botaoDoPainel = useRef<HTMLButtonElement>(null);

  const ultimoTurno = turnos.at(-1);
  const ocupado = ultimoTurno?.tipo === "processando";
  const ultimoProjeto = turnos.reduce(
    (ultimo, turno, indice) => turno.tipo === "pronto" ? indice : ultimo,
    -1,
  );
  const projeto = painel ? turnos[painel.indice] : null;
  const frase = fraseDoTurno(ultimoTurno);
  const etapaAtual = ultimoTurno?.tipo === "pronto" ? (ultimoTurno.resultado.lacunas.length ? 1 : 2) : 0;
  const passo = proximoPasso(ultimoTurno);
  const telaLarga = useTelaLarga();

  const empresaId = empresa?.id;
  useEffect(() => {
    if (!empresaId) return;
    const salva = lerSessao(empresaId);
    if (salva) {
      setTurnos(salva.turnos);
      setTexto(salva.texto);
      const ultimo = salva.turnos.findLast((t) => t.tipo === "pronto");
      if (ultimo?.tipo === "pronto" && ultimo.resultado.base) setBase(ultimo.resultado.base);
    }
    setRestaurado(true);
  }, [empresaId]);

  useEffect(() => {
    if (!empresaId) return;
    const abortar = new AbortController();
    consultarAcervo<Painel>(empresaId, "/painel", abortar.signal)
      .then((d) => {
        if (!abortar.signal.aborted) setSemObras(d.obras === 0);
      })
      .catch(() => undefined);
    return () => abortar.abort();
  }, [empresaId]);

  useEffect(() => {
    if (restaurado && empresaId) salvarSessao(empresaId, turnos, texto);
  }, [restaurado, empresaId, turnos, texto]);

  const alteracoesPendentes = temAjustesNaoSalvos(turnos);
  useEffect(() => {
    if (!alteracoesPendentes) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [alteracoesPendentes]);

  useEffect(() => {
    if (conversa.current) conversa.current.scrollTop = conversa.current.scrollHeight;
  }, [turnos.length, ultimoTurno?.tipo]);

  useEffect(() => {
    if (focarPedido) document.getElementById("pedido")?.focus();
  }, [focarPedido]);

  function atualizarTurno(indice: number, atualizar: (turno: Turno) => Turno) {
    setTurnos((atuais) => atuais.map((turno, posicao) => posicao === indice ? atualizar(turno) : turno));
  }

  /** Um pedido por vez: o ref barra o segundo clique antes de o estado "processando" renderizar. */
  async function executar(
    mensagem: { pedido: string; anexos: string[] },
    buscar: (empresa: string) => Promise<ResultadoPlanejamento>,
    aoFalhar?: () => void,
  ) {
    if (emAndamento.current || ocupado || !empresa) return;
    emAndamento.current = true;
    const id = novoId();
    const indice = turnos.length;
    setTurnos((atuais) => [...atuais, { ...mensagem, id, tipo: "processando" }]);
    try {
      const resultado = await buscar(empresa.id);
      const selecionadas = new Set(resultado.semelhantes.slice(0, REFERENCIAS_PADRAO).map((s) => s.obra.id));
      setTurnos((atuais) => atualizarSeMaisRecente(atuais, id, () => ({
        ...mensagem,
        id,
        tipo: "pronto",
        resultado,
        selecionadas,
        rascunho: rascunhoInicial(resultado),
        erroSalvar: null,
      })));
      document.getElementById("titulo")?.focus({ preventScroll: true });
      // Em tela larga o painel abre ao lado da conversa; na estreita ele cobriria as perguntas, então só abre pelo botão.
      if (telaLarga) escrever({ projeto: String(indice) }, { modo: "push" });
    } catch (err) {
      setTurnos((atuais) => atualizarSeMaisRecente(atuais, id, () => ({
        ...mensagem,
        id,
        tipo: "erro",
        mensagem: err instanceof Error ? err.message : "Erro inesperado ao processar o pedido.",
        lacunas: err instanceof ErroPedido ? err.lacunas : [],
      })));
      aoFalhar?.();
    } finally {
      emAndamento.current = false;
    }
  }

  function enviar(textoDoPedido = texto) {
    const pedido = textoDoPedido.trim();
    const anexos = arquivos;
    if (emAndamento.current || ocupado || !empresa || (!pedido && !anexos.length)) return;
    setTexto("");
    setArquivos([]);
    setErroArquivo(null);
    return executar(
      { pedido, anexos: anexos.map((anexo) => anexo.name) },
      (id) => planejar(id, pedido, anexos, base),
      () => {
        setTexto((atual) => atual || textoDoPedido);
        setArquivos((atual) => (atual.length ? atual : anexos));
      },
    );
  }

  /** Só o último turno pronto refina; a resposta das perguntas e a do painel de medidas seguem o mesmo caminho. */
  function refinar(origem: number, respostas: Respostas, baseDaBusca = turnoPronto(origem)?.resultado.base ?? base) {
    const turno = turnoPronto(origem);
    if (!turno) return;
    const mudouBase = baseDaBusca !== (turno.resultado.base ?? "minhas");
    return executar(
      { pedido: textoDasRespostas(respostas) || (mudouBase ? `Procurar em ${ROTULOS_DA_BASE[baseDaBusca].toLowerCase()}` : ""), anexos: [] },
      (id) => refinarPlanejamento(id, turno.resultado, respostas, baseDaBusca),
    );
  }

  function revisar(origem: number, correcoes: CorrecoesDoPedido) {
    const turno = turnoPronto(origem);
    if (!turno) return;
    return executar(
      { pedido: textoDasCorrecoes(correcoes), anexos: [] },
      (id) => revisarPlanejamento(id, turno.resultado, correcoes),
    );
  }

  function turnoPronto(origem: number) {
    const turno = turnos[origem];
    return turno?.tipo === "pronto" && origem === turnos.length - 1 ? turno : null;
  }

  function mudarBase(nova: BaseDaBusca) {
    setBase(nova);
    const ultimo = turnos.length - 1;
    const turno = turnoPronto(ultimo);
    if (turno && (turno.resultado.base ?? "minhas") !== nova) void refinar(ultimo, {}, nova);
  }

  function escolherArquivos(escolhidos: File[]) {
    setErroArquivo(null);
    const aceitos: File[] = [];
    for (const f of escolhidos) {
      const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
      if (!FORMATOS_ACEITOS.includes(ext)) {
        setErroArquivo(`Formato ${ext} não aceito. Envie PDF com texto selecionável, XLSX, XLS, XLSB, CSV, TXT ou MD.`);
      } else if (f.size > TAMANHO_MAXIMO) {
        setErroArquivo(`${f.name} tem mais de 10 MB. Envie um arquivo menor ou cole o texto.`);
      } else if (aceitos.length >= MAXIMO_ANEXOS) {
        setErroArquivo(`Envie no máximo ${MAXIMO_ANEXOS} arquivos.`);
      } else aceitos.push(f);
    }
    setArquivos(aceitos);
  }

  function abrirPainel(e: MouseEvent<HTMLButtonElement>, indice: number) {
    botaoDoPainel.current = e.currentTarget;
    escrever({ projeto: String(indice) }, { modo: "push" });
  }

  function atualizarProjeto(indice: number, atualizar: (dados: DadosDoProjeto) => DadosDoProjeto) {
    atualizarTurno(indice, (turno) => turno.tipo === "pronto" ? { ...turno, ...atualizar(turno) } : turno);
  }

  function alternarReferencia(indice: number, id: string) {
    atualizarProjeto(indice, (dados) => {
      const selecionadas = new Set(dados.selecionadas);
      if (selecionadas.has(id)) selecionadas.delete(id);
      else selecionadas.add(id);
      const chavesAtuais = new Set(
        agregarMateriais(dados.resultado.semelhantes.filter((s) => selecionadas.has(s.obra.id)).map((s) => s.obra)).map((m) => m.chave),
      );
      const ajustes = Object.fromEntries(Object.entries(dados.rascunho.ajustes).filter(([chave]) => chavesAtuais.has(chave)));
      return { ...dados, selecionadas, rascunho: { ...dados.rascunho, ajustes }, erroSalvar: null };
    });
  }

  function novoChat() {
    if (turnos.length && !window.confirm(alteracoesPendentes
      ? "Iniciar um novo chat? A conversa e os ajustes não salvos serão descartados."
      : "Iniciar um novo chat? A conversa atual será descartada.")) return;
    try {
      sessionStorage.removeItem(CHAVE_SESSAO);
    } catch {
      // Sem armazenamento disponível, não há o que limpar.
    }
    escrever({ projeto: null });
    aoCriarChat();
  }

  async function salvar(indice: number, itens: ItemOrcamento[]) {
    const turno = turnos[indice];
    if (turno.tipo !== "pronto" || !empresa || salvando) return;
    setSalvando(true);
    atualizarProjeto(indice, (dados) => ({ ...dados, erroSalvar: null }));
    const { resultado, selecionadas, rascunho } = turno;
    const { privadas, comuns } = referenciasParaSalvar(resultado.semelhantes, selecionadas);
    try {
      const id = await salvarOrcamento(empresa.id, {
        nome: rascunho.nome.trim(),
        pedido: resultado.pedido,
        markdown: resultado.markdown,
        itens,
        obrasReferencia: privadas,
        referenciasComuns: comuns,
      });
      if (rascunho.servicos) guardarServicosDoOrcamento(id, rascunho.servicos.geracao_id, rascunho.servicos.servicos);
      router.push(rotas.historico(id));
    } catch (e) {
      atualizarProjeto(indice, (dados) => ({
        ...dados,
        erroSalvar: e instanceof Error ? e.message : "Não foi possível salvar o orçamento.",
      }));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <title>Planejar orçamento | TRAÇO</title>
      {/* Na conversa a altura é a da janela menos o espaço do .area-conteudo (tema.css): no celular, 56 px do topo,
          20 + 96 de respiro e 16 recuperados pela margem; no desktop, 36 + 72 com 48 recuperados. */}
      <div className={`flex w-full min-w-0 gap-6 max-lg:flex-col ${ultimoTurno ? "min-h-[26rem] max-[759px]:-mb-4 max-[759px]:h-[calc(100dvh-9.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-[760px]:-mb-12 min-[760px]:h-[calc(100dvh-3.75rem)]" : ""}`}>
      <div className={`flex w-full min-w-0 max-w-3xl flex-col lg:flex-1 ${ultimoTurno ? "mx-auto min-h-0 max-lg:flex-1" : "gap-6 pt-2 lg:mx-0"}`}>
        {ultimoTurno ? (
          // Na conversa o cabeçalho encolhe: o espaço vertical é do histórico e do campo de envio.
          <header className="flex shrink-0 items-start justify-between gap-3">
            <h1 id="titulo" tabIndex={-1} className="min-w-0 text-lg! leading-snug! tracking-normal! text-balance outline-none sm:text-xl!">
              {frase.titulo}
            </h1>
            <button type="button" className={`${botao.secundario} shrink-0`} disabled={salvando} onClick={novoChat}>
              <MessageSquarePlus aria-hidden="true" className="size-4" />
              <span className="max-sm:sr-only">Novo chat</span>
            </button>
          </header>
        ) : (
          <FraseGuia cota={false} titulo={frase.titulo} texto={frase.texto} />
        )}
        <div className={ultimoTurno ? "mt-3 shrink-0 max-md:hidden [@media(max-height:799px)]:hidden" : ""}>
          <LinhaDeCota key={etapaAtual} etapas={ETAPAS} atual={etapaAtual} rotulo="Etapas do novo orçamento" />
        </div>

        {ultimoTurno ? (
          <div ref={conversa} role="log" aria-label="Conversa com o TRAÇO" className="relative min-h-40 flex-1 overflow-y-auto overscroll-contain py-5">
            <ol className="flex flex-col gap-7 px-1">
              {turnos.map((turno, indice) => (
                <li key={indice} className="flex min-w-0 flex-col gap-4">
                  <div className="ml-auto w-fit max-w-[90%] rounded-lg rounded-br-sm bg-primary-soft px-4 py-3 text-foreground">
                    <span className="sr-only">Você</span>
                    {turno.pedido ? <p className="whitespace-pre-wrap wrap-anywhere">{turno.pedido}</p> : null}
                    {turno.anexos.map((anexo, posicao) => (
                      <p key={`${anexo}-${posicao}`} className={`flex items-start gap-2 text-xs text-muted ${turno.pedido || posicao ? "mt-2" : ""}`}>
                        <Paperclip className="size-4 shrink-0" aria-hidden="true" />
                        <span className="wrap-anywhere">{anexo}</span>
                      </p>
                    ))}
                  </div>
                  <div className="flex min-w-0 flex-col gap-2">
                    <p className="text-xs font-semibold text-muted">TRAÇO</p>
                    {turno.tipo === "processando" ? (
                      <div role="status" className="flex flex-col gap-3">
                        <p className="flex items-center gap-3 text-muted">
                          <BarrasDoLogo montando />
                          Lendo o pedido e buscando obras semelhantes no acervo…
                        </p>
                        <div aria-hidden="true" className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
                          <Esqueleto style={{ width: "35%" }} />
                          <Esqueleto />
                          <Esqueleto style={{ width: "70%" }} />
                        </div>
                      </div>
                    ) : turno.tipo === "erro" ? (
                      <Alerta tom="danger" titulo="Não consegui processar o pedido">
                        <p>{turno.mensagem}</p>
                        {turno.lacunas.length ? <p className="mt-1">Você pode incluir {turno.lacunas.join(", ")}.</p> : null}
                        {turno.restaurado && turno.anexos.length ? (
                          <p className="mt-1">Os anexos não ficam salvos ao recarregar a página. Anexe {turno.anexos.join(", ")} de novo para ler {turno.lacunas.length ? turno.lacunas.join(", ") : "os dados do pedido"}.</p>
                        ) : null}
                      </Alerta>
                    ) : (
                      <div className="flex flex-col gap-3 wrap-anywhere">
                        {turno.resultado.entendimento ? <p className="font-medium">{turno.resultado.entendimento}</p> : null}
                        {turno.resultado.respostaIa ? (
                          <TextoDaIa texto={turno.resultado.respostaIa} />
                        ) : (
                          <p>
                            {turno.resultado.semelhantes.length
                              ? `Encontrei ${turno.resultado.semelhantes.length} obras semelhantes no acervo.`
                              : "Não encontrei obras semelhantes a este pedido."}
                            {turno.resultado.entendimento === null ? " A busca foi feita pela leitura automática do pedido." : ""}
                          </p>
                        )}
                        {indice === turnos.length - 1 ? (
                          <>
                            {turno.restaurado && turno.anexos.length && turno.resultado.pendencias?.some((p) => p.tipo !== "conflito") && turno.resultado.lacunas.length ? (
                              <p className="text-sm text-muted">Os anexos não ficam salvos ao recarregar a página. Se {turno.resultado.lacunas.join(", ")} estiver em {turno.anexos.join(", ")}, anexe o arquivo de novo.</p>
                            ) : null}
                            <div id="o-que-falta" className="scroll-mt-4">
                            {turno.resultado.revisao ? (
                              <MedidasDoPedido
                                key={turno.resultado.revisao.revisao_id}
                                revisao={turno.resultado.revisao}
                                anexos={turnoComAnexos(turnos, indice)}
                                pendencias={turno.resultado.pendencias}
                                invalidados={turno.resultado.invalidados}
                                desabilitado={ocupado}
                                aoEnviar={(correcoes) => void revisar(indice, correcoes)}
                              />
                            ) : (
                              <PerguntasDoPedido
                                chaves={turno.resultado.chaves}
                                lacunas={turno.resultado.lacunas}
                                pendencias={turno.resultado.pendencias}
                                desabilitado={ocupado}
                                aoResponder={(respostas) => void refinar(indice, respostas)}
                              />
                            )}
                            </div>
                          </>
                        ) : turno.resultado.lacunas.length ? (
                          <p className="text-sm text-muted">Para refinar a busca, inclua {turno.resultado.lacunas.join(", ")} com a descrição da obra.</p>
                        ) : null}
                        <AvisoDeFontes fontes={turno.resultado.fontesIndisponiveis ?? []} />
                        <ObrasParecidas semelhantes={turno.resultado.semelhantes} />
                        {turno.resultado.semelhantes.length ? (
                          <p className="text-sm text-muted">
                            Pré-selecionamos as {turno.selecionadas.size} mais parecidas{turno.resultado.base && turno.resultado.base !== "minhas" ? ` (${ROTULOS_DA_BASE[turno.resultado.base].toLowerCase()})` : ""}.
                          </p>
                        ) : turno.resultado.fontesIndisponiveis?.length ? null : (turno.resultado.base ?? "minhas") === "comum" ? (
                          <p className="text-sm text-muted">A base comum não tem obras-modelo parecidas com este pedido.</p>
                        ) : (
                          <p className="flex flex-wrap items-center gap-x-1 text-sm text-muted">
                            O acervo não tem obras semelhantes a este pedido. <Link href={rotas.obras()} className="inline-flex min-h-10 items-center font-medium text-primary-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Importe obras anteriores</Link>
                            {indice === turnos.length - 1 && (turno.resultado.base ?? "minhas") === "minhas" ? (
                              <> ou <button type="button" disabled={ocupado} onClick={() => mudarBase("comum")} className={botao.fantasma}>procure na base comum</button></>
                            ) : " para ter referências"}.
                          </p>
                        )}
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={(e) => abrirPainel(e, indice)}
                          className={`${botao.secundario} self-start`}
                        >
                          <PanelRightOpen aria-hidden="true" className="size-4" />
                          Revisar obras e montar orçamento
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {passo && ultimoProjeto >= 0 ? (
          <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border py-3">
            <p className="min-w-0 flex-1 basis-60 text-sm">
              <span className="font-semibold">Próximo passo:</span> {passo.texto}
            </p>
            <div className="flex flex-wrap gap-2">
              {passo.ancora ? (
                <button
                  type="button"
                  className={botao.pequeno}
                  onClick={() => document.getElementById("o-que-falta")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                >
                  <ArrowDown aria-hidden="true" className="size-4" />
                  {passo.ancora}
                </button>
              ) : null}
              {painel ? null : (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  disabled={ocupado}
                  onClick={(e) => abrirPainel(e, ultimoProjeto)}
                  className={`${botao.primario} h-10`}
                >
                  <PanelRightOpen aria-hidden="true" className="size-4" />
                  Montar orçamento
                </button>
              )}
            </div>
          </div>
        ) : null}

        <div className={`flex flex-col gap-2 ${ultimoTurno ? "shrink-0 border-t border-border pt-3" : "gap-3"}`}>
          <SeletorDeBase base={base} semObras={semObras} desabilitado={ocupado} aoMudar={mudarBase} />
          <CampoPedido
            empresaId={empresa?.id}
            texto={texto}
            aoMudarTexto={setTexto}
            arquivos={arquivos}
            aoEscolherArquivos={escolherArquivos}
            erro={erroArquivo}
            ocupado={ocupado}
            centralizado={!ultimoTurno}
            exemplos={EXEMPLOS}
            aoEnviar={(pedido) => void enviar(pedido)}
          />
        </div>
      </div>

      {!painel ? (
        <aside
          aria-labelledby="como-compara"
          className={`h-fit w-full max-w-3xl shrink-0 gap-2.5 border-l-[3px] border-accent py-0.5 pl-4 text-sm text-muted lg:sticky lg:top-6 lg:w-72 xl:w-80 ${ultimoTurno ? "hidden lg:grid" : "grid"}`}
        >
          <h2 id="como-compara" className="text-[0.9375rem] font-bold text-foreground">Como o TRAÇO compara</h2>
          <p>O TRAÇO procura no acervo da empresa as obras mais parecidas com o seu pedido e mostra o grau de semelhança de cada uma.</p>
        </aside>
      ) : null}

      {painel && projeto?.tipo === "pronto" ? (
        <PainelDoProjeto
          key={painel.indice}
          dados={projeto}
          aberto={painel.aberto}
          abaInicial={projeto.selecionadas.size ? "calculadora" : "ranking"}
          empresaId={empresa?.id}
          salvando={salvando}
          aoAlternarReferencia={(id) => alternarReferencia(painel.indice, id)}
          aoMudarRascunho={(rascunho) => atualizarProjeto(painel.indice, (dados) => ({ ...dados, rascunho }))}
          aoSalvar={(itens) => void salvar(painel.indice, itens)}
          aoFechar={() => escrever({ projeto: null })}
          aoRestaurarFoco={() => botaoDoPainel.current?.focus()}
        />
      ) : null}
      </div>
    </>
  );
}
