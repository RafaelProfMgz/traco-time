"use client";

import { CornerDownRight, FileAudio } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { BarrasDoLogo } from "@/components/guia/BarrasDoLogo";
import { botao, card } from "@/components/ui";
import { ApiErro } from "@/lib/api";
import {
  destacarTrechos,
  DURACAO_MAXIMA_AUDIO_S,
  FORMATOS_DE_AUDIO,
  formatarDuracao,
  lerDuracaoDoAudio,
  mensagemDoErroDeAudio,
  rotuloDaIncerteza,
  TIPOS_DE_AUDIO,
  validarArquivoDeAudio,
  validarDuracaoDoAudio,
  type TrechoIncerto,
} from "@/lib/audio-enviado";
import { FORMATOS_ACEITOS, MAXIMO_ANEXOS, transcreverAudio } from "@/lib/servico";
import { iniciarCapturaDeVoz, type CapturaDeVoz } from "@/lib/voz";

type Gravacao =
  | { tipo: "parado" }
  | { tipo: "preparando" }
  | { tipo: "gravando"; segundos: number }
  | { tipo: "transcrevendo" };

type EnvioDeAudio =
  | { tipo: "parado" }
  | { tipo: "lendo"; nome: string }
  | { tipo: "enviando"; nome: string; duracao: number | null };

function tempo(segundos: number) {
  return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
}

/**
 * Entrada do pedido no estilo conversa com IA (M6). Sem conversa, é uma caixa grande no centro;
 * depois do primeiro pedido, vira a caixa de refinamento abaixo da resposta.
 */
export function CampoPedido({
  empresaId,
  texto,
  aoMudarTexto,
  arquivos,
  aoEscolherArquivos,
  erro,
  ocupado,
  centralizado,
  exemplos,
  aoEnviar,
}: {
  empresaId: string | undefined;
  texto: string;
  aoMudarTexto: (texto: string) => void;
  arquivos: File[];
  aoEscolherArquivos: (arquivos: File[]) => void;
  erro: string | null;
  ocupado: boolean;
  centralizado: boolean;
  exemplos: string[];
  aoEnviar: (pedido?: string) => void;
}) {
  const inputArquivo = useRef<HTMLInputElement>(null);
  const areaTexto = useRef<HTMLTextAreaElement>(null);
  const captura = useRef<CapturaDeVoz | null>(null);
  const solicitacao = useRef<AbortController | null>(null);
  const [gravacao, setGravacao] = useState<Gravacao>({ tipo: "parado" });
  const [erroAudio, setErroAudio] = useState<string | null>(null);
  const inputAudio = useRef<HTMLInputElement>(null);
  const envioAtual = useRef<AbortController | null>(null);
  const [envio, setEnvio] = useState<EnvioDeAudio>({ tipo: "parado" });
  const [avisoAudio, setAvisoAudio] = useState<string | null>(null);
  const [incertos, setIncertos] = useState<TrechoIncerto[]>([]);
  const [confirmados, setConfirmados] = useState<ReadonlySet<number>>(new Set());
  const pendentes = destacarTrechos(texto, incertos, confirmados);
  const textoAtual = useRef(texto);
  const enviarAtual = useRef(aoEnviar);
  const haIncertos = useRef(false);
  useEffect(() => {
    textoAtual.current = texto;
    enviarAtual.current = aoEnviar;
    haIncertos.current = pendentes.length > 0;
  }, [texto, aoEnviar, pendentes.length]);

  const pararGravacao = useCallback(() => {
    if (!captura.current) return;
    setGravacao({ tipo: "transcrevendo" });
    captura.current.parar();
  }, []);

  // Conta o tempo e para sozinho no limite.
  useEffect(() => {
    if (gravacao.tipo !== "gravando") return;
    const relogio = setInterval(() => {
      setGravacao((g) => (g.tipo === "gravando" ? { tipo: "gravando", segundos: g.segundos + 1 } : g));
    }, 1000);
    return () => clearInterval(relogio);
  }, [gravacao.tipo]);

  useEffect(() => {
    if (gravacao.tipo === "gravando" && gravacao.segundos >= DURACAO_MAXIMA_AUDIO_S) pararGravacao();
  }, [gravacao, pararGravacao]);

  useEffect(() => () => {
    solicitacao.current?.abort();
    envioAtual.current?.abort();
  }, []);

  async function enviarAudio(arquivo: File | undefined) {
    if (inputAudio.current) inputAudio.current.value = "";
    if (!arquivo || !empresaId || ocupado || envioAtual.current || solicitacao.current) return;
    setErroAudio(null);
    setAvisoAudio(null);
    const invalido = validarArquivoDeAudio(arquivo);
    if (invalido) {
      setErroAudio(invalido);
      return;
    }
    const controle = new AbortController();
    envioAtual.current = controle;
    setEnvio({ tipo: "lendo", nome: arquivo.name });
    try {
      const duracao = await lerDuracaoDoAudio(arquivo, controle.signal);
      if (controle.signal.aborted) return;
      const longo = validarDuracaoDoAudio(duracao);
      if (longo) {
        setErroAudio(longo);
        return;
      }
      setEnvio({ tipo: "enviando", nome: arquivo.name, duracao });
      const resposta = await transcreverAudio(empresaId, arquivo, arquivo.name, controle.signal);
      if (controle.signal.aborted) return;
      const falado = resposta.texto.trim();
      if (!falado) {
        setErroAudio("Nenhuma fala foi reconhecida nesse áudio.");
        return;
      }
      const trechos = resposta.trechos_incertos ?? [];
      const total = resposta.duracao_segundos ?? duracao;
      aoMudarTexto([textoAtual.current.trim(), falado].filter(Boolean).join("\n"));
      setIncertos((atuais) => [...atuais, ...trechos]);
      setAvisoAudio(
        `Áudio${total ? ` de ${formatarDuracao(total)}` : ""} transcrito. Revise o texto${trechos.length ? " e confira os trechos destacados" : ""} antes de buscar.`,
      );
      areaTexto.current?.focus();
    } catch (erro) {
      if (controle.signal.aborted) return;
      setErroAudio(mensagemDoErroDeAudio(erro instanceof ApiErro ? erro.status : undefined, erro instanceof Error ? erro.message : ""));
    } finally {
      if (envioAtual.current === controle) {
        envioAtual.current = null;
        setEnvio({ tipo: "parado" });
      }
    }
  }

  function cancelarEnvio() {
    envioAtual.current?.abort();
    envioAtual.current = null;
    setEnvio({ tipo: "parado" });
    setAvisoAudio("Envio do áudio cancelado.");
  }

  function limparIncertos() {
    setIncertos([]);
    setConfirmados(new Set());
  }

  async function iniciarGravacao() {
    if (!empresaId || ocupado || solicitacao.current || envioAtual.current) return;
    const controle = new AbortController();
    solicitacao.current = controle;
    setErroAudio(null);
    setGravacao({ tipo: "preparando" });

    function finalizar() {
      captura.current = null;
      solicitacao.current = null;
      setGravacao({ tipo: "parado" });
    }

    function falhar(mensagem: string) {
      if (controle.signal.aborted) return;
      finalizar();
      setErroAudio(mensagem);
    }

    try {
      const voz = await iniciarCapturaDeVoz(empresaId, controle.signal, {
        aoTranscrever: () => setGravacao({ tipo: "transcrevendo" }),
        aoFalhar: falhar,
        aoConcluir: (falado) => {
          if (controle.signal.aborted) return;
          if (!falado.trim()) {
            falhar("Nenhuma fala foi reconhecida. Grave novamente.");
            return;
          }
          const pedido = [textoAtual.current.trim(), falado.trim()].filter(Boolean).join("\n");
          finalizar();
          aoMudarTexto(pedido);
          if (!haIncertos.current) enviarAtual.current(pedido);
        },
      });
      if (voz && solicitacao.current === controle && !controle.signal.aborted) {
        captura.current = voz;
        setGravacao({ tipo: "gravando", segundos: 0 });
      }
    } catch (erro) {
      falhar(erro instanceof Error ? erro.message : "Não foi possível iniciar a gravação.");
    }
  }

  function enviarPedido() {
    if (gravacao.tipo !== "parado" || envio.tipo !== "parado" || pendentes.length) return;
    limparIncertos();
    setAvisoAudio(null);
    aoEnviar();
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    enviarPedido();
  }

  function aoTeclar(e: KeyboardEvent<HTMLTextAreaElement>) {
    const toque = window.matchMedia("(pointer: coarse)").matches;
    if (e.key === "Enter" && !e.shiftKey && !toque) {
      e.preventDefault();
      enviarPedido();
    }
  }

  function removerArquivo(indice: number) {
    aoEscolherArquivos(arquivos.filter((_, posicao) => posicao !== indice));
    if (inputArquivo.current) inputArquivo.current.value = "";
  }

  function escolherArquivos(escolhidos: FileList | null) {
    aoEscolherArquivos([...arquivos, ...(escolhidos ?? [])]);
    if (inputArquivo.current) inputArquivo.current.value = "";
  }

  const gravando = gravacao.tipo === "gravando";
  const transcrevendo = gravacao.tipo === "transcrevendo";
  const preparando = gravacao.tipo === "preparando";
  const enviandoAudio = envio.tipo !== "parado";
  const progressoDoEnvio = envio.tipo === "lendo"
    ? `Conferindo ${envio.nome}…`
    : envio.tipo === "enviando"
      ? `Enviando e transcrevendo ${envio.nome}${envio.duracao ? ` (${formatarDuracao(envio.duracao)})` : ""}…`
      : null;
  const podeEnviar = !ocupado && gravacao.tipo === "parado" && !enviandoAudio && !pendentes.length && Boolean(texto.trim() || arquivos.length);
  const iconeBotao = "inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium border-border-input bg-surface text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";

  const formulario = (
    <form onSubmit={enviar} className="no-print @container flex w-full flex-col gap-2">
      <div className={`${card} flex flex-col gap-2 transition-[border-color,box-shadow] duration-150 ease-out focus-within:border-ring focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--ring)_22%,transparent)] ${centralizado ? "campo-prancheta p-4 sm:p-5" : "p-3"}`}>
        <label htmlFor="pedido" className="sr-only">
          {centralizado ? "Pedido do cliente" : "Novo pedido ou pedido refinado"}
        </label>
        <textarea
          ref={areaTexto}
          id="pedido"
          rows={centralizado ? 5 : 2}
          value={texto}
          onChange={(e) => aoMudarTexto(e.target.value)}
          onKeyDown={aoTeclar}
          disabled={transcrevendo}
          placeholder={
            centralizado
              ? "Descreva o pedido do cliente. Ex.: armazém graneleiro de 4.800 m², 60 mil t, Sorriso/MT, estaca hélice contínua"
              : "Refine o pedido ou descreva um novo"
          }
          className={`w-full resize-none bg-transparent px-1 py-1 outline-none placeholder:text-muted/75 ${centralizado ? "min-h-36 text-lg leading-relaxed" : "min-h-12"}`}
          aria-describedby="dica-pedido"
        />

        {arquivos.length ? (
          <ul aria-label="Arquivos anexados" className="flex flex-wrap gap-2">
            {arquivos.map((arquivo, indice) => (
              <li key={`${arquivo.name}-${indice}`} className="flex items-center gap-2 rounded-md bg-surface-muted px-2 py-1 text-xs">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-4 shrink-0 text-muted">
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                  <path d="M14 3v5h5" />
                </svg>
                <span className="max-w-64 truncate font-mono" title={arquivo.name}>
                  {arquivo.name}
                </span>
                <button type="button" onClick={() => removerArquivo(indice)} className={`${botao.fantasma} min-h-10`} aria-label={`Remover ${arquivo.name}`}>
                  Remover
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {pendentes.length ? (
          <section aria-labelledby="titulo-incertos" className="flex flex-col gap-2 rounded-md border-l-[3px] border-warning bg-warning-bg px-3 py-2 text-sm">
            <h3 id="titulo-incertos" className="font-medium">
              {pendentes.length === 1 ? "Confira este trecho do áudio antes de buscar" : `Confira estes ${pendentes.length} trechos do áudio antes de buscar`}
            </h3>
            <ul className="flex flex-col gap-2">
              {pendentes.map((d) => (
                <li key={d.indice} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 wrap-anywhere">
                    <span className="text-muted">{d.antes}</span>
                    <mark className="border-b-2 border-warning bg-transparent font-semibold text-foreground">{d.marcado}</mark>
                    <span className="text-muted">{d.depois}</span>
                    <span className="block text-xs text-muted">
                      {d.trecho.motivo ? `${rotuloDaIncerteza(d.trecho.motivo)}, ` : ""}em {formatarDuracao(d.trecho.inicio_s)} do áudio
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmados((atuais) => new Set(atuais).add(d.indice))}
                    className={botao.pequeno}
                  >
                    Está certo<span className="sr-only">: {d.marcado}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">Se estiver errado, corrija direto no texto do pedido.</p>
          </section>
        ) : null}

        {enviandoAudio ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
            <BarrasDoLogo montando className="scale-75" />
            <span className="min-w-0 wrap-anywhere">{progressoDoEnvio}</span>
            <button type="button" onClick={cancelarEnvio} className={botao.pequeno}>
              Cancelar envio
            </button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <input
              ref={inputArquivo}
              id="arquivo"
              type="file"
              accept={FORMATOS_ACEITOS.join(",")}
              className="sr-only"
              tabIndex={-1}
              multiple
              aria-label={`Arquivos do pedido (PDF, XLSX, XLS, XLSB, CSV, TXT ou MD, até ${MAXIMO_ANEXOS})`}
              onChange={(e) => escolherArquivos(e.target.files)}
            />
            <button
              type="button"
              onClick={() => inputArquivo.current?.click()}
              disabled={ocupado || gravando || transcrevendo || preparando || enviandoAudio || arquivos.length >= MAXIMO_ANEXOS}
              className={iconeBotao}
              aria-label={`Anexar arquivos (PDF, XLSX, XLS, XLSB, CSV, TXT ou MD, até ${MAXIMO_ANEXOS})`}
              title={`Anexar arquivos (PDF, XLSX, XLS, XLSB, CSV, TXT ou MD, até ${MAXIMO_ANEXOS})`}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
                <path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" />
              </svg>
              <span className="hidden @2xl:inline">Anexar</span>
            </button>
            {gravando ? (
              <button
                type="button"
                onClick={pararGravacao}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-danger px-3 text-sm font-medium text-danger hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label="Parar gravação e enviar pedido"
              >
                <span className="size-2.5 rounded-full motion-safe:animate-pulse bg-danger" aria-hidden="true" />
                <span className="tabular-nums">{tempo(gravacao.segundos)}</span>
                Parar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void iniciarGravacao()}
                disabled={ocupado || transcrevendo || preparando || enviandoAudio || !empresaId}
                className={iconeBotao}
                aria-label="Gravar áudio e converter em texto"
                title="Gravar áudio e converter em texto"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
                <span className="hidden @2xl:inline">Gravar áudio</span>
              </button>
            )}
            <input
              ref={inputAudio}
              id="arquivo-audio"
              type="file"
              accept={[...FORMATOS_DE_AUDIO, ...TIPOS_DE_AUDIO].join(",")}
              className="sr-only"
              tabIndex={-1}
              aria-label="Arquivo de áudio do pedido (MP3, M4A, OGG ou Opus, até 5 minutos)"
              onChange={(e) => void enviarAudio(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => inputAudio.current?.click()}
              disabled={ocupado || gravacao.tipo !== "parado" || enviandoAudio || !empresaId}
              className={iconeBotao}
              aria-label="Enviar áudio (MP3, M4A, OGG ou Opus, até 5 minutos)"
              title="Enviar áudio (MP3, M4A, OGG ou Opus, até 5 minutos)"
            >
              <FileAudio aria-hidden="true" strokeWidth={1.75} className="size-5" />
              <span className="hidden @2xl:inline">Enviar áudio</span>
            </button>
            {transcrevendo || preparando ? (
              <span role="status" className="text-xs text-muted">
                {preparando ? "Ativando o microfone…" : "Transcrevendo o áudio…"}
              </span>
            ) : null}
          </div>
          <button type="submit" disabled={!podeEnviar} aria-busy={ocupado || undefined} className={`${botao.primario} h-11`}>
            {ocupado ? (
              <>
                <BarrasDoLogo montando className="scale-75" />
                Buscando…
              </>
            ) : (
              <>
                <span className="@2xl:hidden">Buscar obras</span>
                <span className="hidden @2xl:inline">Buscar obras semelhantes</span>
              </>
            )}
          </button>
        </div>
      </div>

      <p id="dica-pedido" className={centralizado ? "text-xs text-muted sm:text-center" : "sr-only"}>
        <span className="hidden pointer-fine:inline">Enter envia, Shift + Enter quebra a linha. </span>
        Escreva, anexe até {MAXIMO_ANEXOS} arquivos (PDF com texto selecionável, XLSX, XLS, XLSB, CSV, TXT ou MD, até 10 MB cada) ou grave um áudio: ao parar, o TRAÇO transcreve e envia o pedido.
        {" "}Um áudio enviado (MP3, M4A, OGG ou Opus, até 5 minutos) volta como texto para você revisar antes de buscar.
      </p>
      <p role="status" className={avisoAudio && !progressoDoEnvio ? "text-xs text-muted" : "sr-only"}>
        {progressoDoEnvio ?? avisoAudio}
      </p>
      {erro || erroAudio ? (
        <p role="alert" className="text-xs text-danger">
          {erro ?? erroAudio}
        </p>
      ) : null}
      {centralizado ? (
        <div className="mt-2 flex flex-col gap-2">
          <p id="titulo-exemplos" className="text-sm text-muted">Ou comece por um exemplo:</p>
          <ul aria-labelledby="titulo-exemplos" className="grid gap-2 md:grid-cols-3">
            {exemplos.map((ex) => (
              <li key={ex}>
                <button
                  type="button"
                  onClick={() => {
                    aoMudarTexto(ex);
                    areaTexto.current?.focus();
                  }}
                  className="group flex h-full min-h-11 w-full items-start gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm leading-snug transition-colors duration-150 ease-out hover:border-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <CornerDownRight aria-hidden="true" strokeWidth={1.75} className="mt-0.5 size-4 shrink-0 text-muted group-hover:text-primary-text" />
                  <span>{ex}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );

  return formulario;
}
