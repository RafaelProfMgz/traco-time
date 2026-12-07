"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { FichaObra } from "@/components/FichaObra";
import { HistoricoDaObra } from "@/components/historico/HistoricoDaObra";
import { botao } from "@/components/ui";
import { descreverOrigemDaReferencia } from "@/lib/pedido";
import type { ObraSemelhante } from "@/lib/tipos";

/**
 * Dialog de detalhes do projeto (M10), com a origem de cada valor: campos de projeto, itens de
 * planilha e, abaixo, todos os dados das planilhas da obra (propostas, histórico, custos,
 * armazéns, orçamento), as mesmas abas da ficha completa.
 */
export function DialogObra({
  item,
  empresa,
  aoFechar,
}: {
  item: ObraSemelhante | null;
  empresa: string | undefined;
  aoFechar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const comum = item?.origem === "comum";

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (item && !d.open) d.showModal();
    if (!item && d.open) d.close();
  }, [item]);

  return (
    <dialog
      ref={ref}
      onClose={aoFechar}
      aria-labelledby="titulo-dialog-obra"
      // Tela cheia, por cima de tudo (o showModal põe o dialog na camada superior do navegador).
      className="dialog-animado fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto overscroll-contain rounded-none border-0 bg-surface p-0 text-foreground backdrop:bg-black/60"
    >
      {item ? (
        <div className="flex flex-col">
          <div className="sticky top-0 z-10 border-b border-border bg-surface">
            <div className="mx-auto flex w-full max-w-7xl items-start justify-between gap-4 px-4 py-4 sm:px-6">
            <div>
              <h2 id="titulo-dialog-obra" className="text-xl font-semibold">
                {item.obra.nome}
              </h2>
              <p className="text-xs text-muted">
                {item.obra.tipologia} · similaridade {item.similaridade}%{comum ? ` · ${descreverOrigemDaReferencia(item)}` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              {comum ? null : (
                <Link href={`/obras/${item.obra.id}`} target="_blank" rel="noopener" className={botao.pequeno}>
                  Ficha completa e PDF ↗<span className="sr-only"> (abre em nova aba)</span>
                </Link>
              )}
              <button type="button" onClick={aoFechar} className={botao.pequeno}>
                Fechar
              </button>
            </div>
            </div>
          </div>
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-6 sm:px-6">
            <FichaObra obra={item.obra} semelhante={item} />
            {empresa && !comum ? <HistoricoDaObra key={item.obra.id} empresa={empresa} obraId={Number(item.obra.id)} /> : null}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
