"use client";

import { botao } from "@/components/ui";
import { ROTULOS_DA_BASE } from "@/lib/pedido";
import type { BaseDaBusca } from "@/lib/tipos";

const BASES = Object.keys(ROTULOS_DA_BASE) as BaseDaBusca[];

/** Onde a próxima busca procura. Empresa sem obras no acervo recebe a sugestão da base comum. */
export function SeletorDeBase({
  base,
  semObras,
  desabilitado,
  aoMudar,
}: {
  base: BaseDaBusca;
  semObras: boolean;
  desabilitado: boolean;
  aoMudar: (base: BaseDaBusca) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id="base-da-busca" className="text-sm font-medium">Procurar em</span>
        <div role="radiogroup" aria-labelledby="base-da-busca" className="inline-flex max-w-full rounded-md border border-border-input bg-surface p-0.5">
          {BASES.map((b) => (
            <label
              key={b}
              className="inline-flex h-10 min-w-0 cursor-pointer items-center justify-center rounded px-2.5 text-sm sm:px-3 transition-colors has-checked:bg-primary has-checked:text-primary-foreground has-disabled:cursor-default has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-ring motion-reduce:transition-none"
            >
              <input
                type="radio"
                name="base-da-busca"
                value={b}
                checked={base === b}
                disabled={desabilitado}
                onChange={() => aoMudar(b)}
                className="sr-only"
              />
              {ROTULOS_DA_BASE[b]}
            </label>
          ))}
        </div>
      </div>
      {semObras && base === "minhas" ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
          Sua empresa ainda não tem obras no acervo.
          <button type="button" className={botao.fantasma} disabled={desabilitado} onClick={() => aoMudar("comum")}>
            Usar a base comum
          </button>
        </p>
      ) : null}
    </div>
  );
}
