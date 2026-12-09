"use client";

import { ArrowRight, LoaderCircle, MessageCircleQuestion, Search, SendHorizontal, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { abrirPaleta } from "@/components/app/PaletaComandos";
import { Conteudo } from "@/components/TextoDaIa";
import { botao } from "@/components/ui";
import { perguntarAjuda, type RespostaDaAjuda } from "@/lib/api";

type Mensagem =
  | { id: number; papel: "usuario"; texto: string }
  | { id: number; papel: "assistente"; texto: string; artigos: RespostaDaAjuda["artigos"]; origem: RespostaDaAjuda["origem"] }
  | { id: number; papel: "erro"; texto: string };

const SUGESTOES = [
  "Como monto um novo orçamento?",
  "Como importo a tabela de preços?",
  "Como aprovo os dados na revisão?",
  "Como comparo duas obras?",
];

/** Mensagens enviadas ao backend como contexto: só as últimas trocas, sem erros. */
const MAX_HISTORICO = 6;

/** Telas com campo de envio no rodapé: o botão flutuante cobriria a ação principal. */
const TELAS_SEM_BOTAO = ["/projetar", "/pranchas"];

/**
 * Botões flutuantes: busca global (só no celular) e ajuda do TRAÇO. A ajuda é o botão no canto inferior direito que abre uma conversa curta sobre como usar o sistema.
 * A resposta vem de artigos de ajuda (POST /ajuda/perguntar); nenhum dado da empresa é enviado.
 */
export function AjudaFlutuante() {
  const caminho = usePathname();
  const [aberta, setAberta] = useState(false);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const proximoId = useRef(1);
  const botaoAbrir = useRef<HTMLButtonElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const abortar = useRef<AbortController | null>(null);
  const titulo = useId();

  useEffect(() => {
    if (aberta) campo.current?.focus();
  }, [aberta]);

  useEffect(() => {
    if (lista.current) lista.current.scrollTop = lista.current.scrollHeight;
  }, [mensagens.length, enviando]);

  useEffect(() => () => abortar.current?.abort(), []);

  if (TELAS_SEM_BOTAO.includes(caminho)) return null;

  function fechar() {
    setAberta(false);
    botaoAbrir.current?.focus();
  }

  async function enviar(pergunta: string) {
    const limpa = pergunta.trim();
    if (!limpa || enviando) return;
    const historico = mensagens
      .filter((m): m is Exclude<Mensagem, { papel: "erro" }> => m.papel !== "erro")
      .slice(-MAX_HISTORICO)
      .map(({ papel, texto: t }) => ({ papel, texto: t.slice(0, 1500) }));
    setMensagens((atuais) => [...atuais, { id: proximoId.current++, papel: "usuario", texto: limpa }]);
    setTexto("");
    setEnviando(true);
    abortar.current?.abort();
    const controle = new AbortController();
    abortar.current = controle;
    try {
      const r = await perguntarAjuda(limpa.slice(0, 500), historico, caminho, controle.signal);
      setMensagens((atuais) => [...atuais, { id: proximoId.current++, papel: "assistente", texto: r.resposta, artigos: r.artigos, origem: r.origem }]);
    } catch (e) {
      if (controle.signal.aborted) return;
      setMensagens((atuais) => [
        ...atuais,
        { id: proximoId.current++, papel: "erro", texto: e instanceof Error ? e.message : "Não foi possível responder agora." },
      ]);
    } finally {
      if (!controle.signal.aborted) setEnviando(false);
      campo.current?.focus();
    }
  }

  function aoEnviar(e: FormEvent) {
    e.preventDefault();
    void enviar(texto);
  }

  function aoTeclar(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void enviar(texto);
    }
  }

  return (
    <div className="no-print">
      {aberta ? (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby={titulo}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              fechar();
            }
          }}
          className="fixed right-4 bottom-[calc(9.5rem+env(safe-area-inset-bottom))] z-40 flex h-[min(34rem,calc(100dvh-14rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-surface text-foreground shadow-lg min-[760px]:right-6 min-[760px]:bottom-24 min-[760px]:h-[min(36rem,calc(100dvh-8rem))]"
        >
          <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <h2 id={titulo} className="text-base font-semibold">Ajuda do TRAÇO</h2>
              <p className="text-xs text-muted">Dúvidas sobre como usar o sistema. Não vê os dados da sua empresa.</p>
            </div>
            <button
              type="button"
              onClick={fechar}
              className="grid size-10 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X aria-hidden="true" className="size-5" />
              <span className="sr-only">Fechar ajuda</span>
            </button>
          </header>

          <div ref={lista} role="log" aria-label="Conversa com a ajuda" className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3 text-sm">
            <p className="rounded-lg bg-surface-muted px-3 py-2">
              Oi! Posso explicar como fazer as tarefas no TRAÇO: montar orçamentos, importar preços, revisar dados, comparar obras e mais.
            </p>
            {mensagens.length === 0 ? (
              <ul aria-label="Sugestões de pergunta" className="flex flex-col gap-2">
                {SUGESTOES.map((s) => (
                  <li key={s}>
                    <button
                      type="button"
                      onClick={() => void enviar(s)}
                      className="w-full rounded-lg border border-border px-3 py-2 text-left hover:border-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {mensagens.map((m) =>
              m.papel === "usuario" ? (
                <p key={m.id} className="ml-auto max-w-[85%] rounded-lg rounded-br-sm bg-primary-soft px-3 py-2 whitespace-pre-wrap wrap-anywhere">
                  <span className="sr-only">Você: </span>
                  {m.texto}
                </p>
              ) : m.papel === "erro" ? (
                <p key={m.id} role="alert" className="rounded-lg border-l-[3px] border-danger bg-surface-muted px-3 py-2 text-danger">
                  {m.texto}
                </p>
              ) : (
                <div key={m.id} className="flex max-w-[95%] flex-col gap-2 wrap-anywhere">
                  <span className="sr-only">Ajuda: </span>
                  <Conteudo texto={m.texto} />
                  {m.artigos.some((a) => a.rota) ? (
                    <ul aria-label="Telas citadas" className="flex flex-wrap gap-2">
                      {m.artigos.filter((a) => a.rota).slice(0, 2).map((a) => (
                        <li key={a.id}>
                          <Link href={a.rota as string} onClick={() => setAberta(false)} className={`${botao.pequeno} text-xs`}>
                            {a.titulo}
                            <ArrowRight aria-hidden="true" className="size-3.5" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {m.origem === "ia" ? <p className="text-xs text-muted">Resposta automática. Confira na tela antes de seguir.</p> : null}
                </div>
              ),
            )}
            {enviando ? (
              <p role="status" className="flex items-center gap-2 text-muted">
                <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                Procurando na ajuda…
              </p>
            ) : null}
          </div>

          <form onSubmit={aoEnviar} className="flex items-end gap-2 border-t border-border p-3">
            <label htmlFor="pergunta-ajuda" className="sr-only">Sua dúvida</label>
            <textarea
              ref={campo}
              id="pergunta-ajuda"
              rows={1}
              maxLength={500}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={aoTeclar}
              placeholder="Escreva sua dúvida"
              className="max-h-28 min-h-10 flex-1 resize-none rounded-lg border border-border-input bg-surface px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring"
            />
            <button type="submit" disabled={enviando || !texto.trim()} className={`${botao.primario} size-10 shrink-0 px-0`}>
              <SendHorizontal aria-hidden="true" className="size-4" />
              <span className="sr-only">Enviar dúvida</span>
            </button>
          </form>
        </section>
      ) : null}

      {aberta ? null : (
        // No celular a busca global também fica à mão, acima da ajuda; no computador ela está no menu e no Ctrl K.
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={abrirPaleta}
          className="fixed right-5 bottom-[calc(10rem+env(safe-area-inset-bottom))] z-40 grid size-12 place-items-center rounded-full border border-border bg-surface text-foreground shadow-lg hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring min-[760px]:hidden"
        >
          <Search aria-hidden="true" className="size-5" />
          <span className="sr-only">Buscar ou ir para</span>
        </button>
      )}

      <button
        ref={botaoAbrir}
        type="button"
        aria-expanded={aberta}
        aria-haspopup="dialog"
        onClick={() => (aberta ? fechar() : setAberta(true))}
        className="fixed right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring min-[760px]:right-6 min-[760px]:bottom-6"
      >
        {aberta ? <X aria-hidden="true" className="size-6" /> : <MessageCircleQuestion aria-hidden="true" className="size-6" />}
        <span className="sr-only">{aberta ? "Fechar ajuda" : "Ajuda do TRAÇO"}</span>
      </button>
    </div>
  );
}
