"use client";

import { useState, type FormEvent } from "react";
import { botao, campo as estiloCampo } from "@/components/ui";
import { ROTULOS, UNIDADES } from "@/lib/extracao";
import { aplicarRespostas, campoDoRotulo, type Respostas } from "@/lib/refinamento";
import type { ChavesPedido, PendenciaDoPedido } from "@/lib/tipos";

export const PERGUNTAS: Record<keyof ChavesPedido, string> = {
  tipologia: "Que tipo de obra é?",
  area: "Qual a área construída, em m²?",
  comprimento: "Qual o comprimento, em m?",
  largura: "Qual a largura, em m?",
  altura: "Qual a altura, em m?",
  capacidade: "Qual a capacidade, em toneladas?",
  cidade: "Em qual cidade fica a obra?",
  uf: "Em qual estado (UF)?",
  fundacao: "Qual o tipo de fundação?",
};

const valorLido = (chaves: ChavesPedido, campo: keyof ChavesPedido) => {
  const valor = chaves[campo];
  return `${typeof valor === "number" ? valor.toLocaleString("pt-BR") : valor}${UNIDADES[campo] ? ` ${UNIDADES[campo]}` : ""}`;
};

/**
 * Cada dado que faltou vira uma pergunta; os já lidos podem ser corrigidos. Só os campos respondidos
 * mudam: o resto do pedido continua com as chaves do turno anterior.
 */
export function PerguntasDoPedido({
  chaves,
  lacunas,
  pendencias = [],
  desabilitado,
  aoResponder,
}: {
  chaves: ChavesPedido;
  lacunas: string[];
  pendencias?: PendenciaDoPedido[];
  desabilitado: boolean;
  aoResponder: (respostas: Respostas) => void;
}) {
  const [respostas, setRespostas] = useState<Respostas>({});
  const [erro, setErro] = useState<string | null>(null);
  const faltando = lacunas.flatMap((l) => {
    const campo = campoDoRotulo(l);
    return campo ? [campo] : [];
  });
  const lidos = (Object.keys(ROTULOS) as (keyof ChavesPedido)[]).filter((c) => chaves[c] !== null);
  const preenchidas = [...faltando, ...lidos].filter((c) => respostas[c]?.trim());

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!preenchidas.length || desabilitado) return;
    const { alterados, invalidos } = aplicarRespostas(chaves, respostas);
    if (invalidos.length) {
      setErro(`Não entendi ${invalidos.map((c) => ROTULOS[c]).join(", ")}. Informe só o valor, como "1.200" ou "MT".`);
      return;
    }
    if (!alterados.length) {
      setErro("As respostas repetem os dados que já estavam no pedido.");
      return;
    }
    setErro(null);
    aoResponder(Object.fromEntries(alterados.map((c) => [c, respostas[c]?.trim()])));
  }

  const entrada = (campo: keyof ChavesPedido, rotulo: string, dica?: string) => {
    const id = `refinar-${campo}`;
    return (
      <div key={campo} className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium">{rotulo}</label>
        {dica ? <p id={`${id}-dica`} className="text-xs text-muted">{dica}</p> : null}
        <input
          id={id}
          value={respostas[campo] ?? ""}
          onChange={(e) => setRespostas((r) => ({ ...r, [campo]: e.target.value }))}
          aria-describedby={dica ? `${id}-dica` : undefined}
          className={`${estiloCampo} h-11 w-full`}
          autoComplete="off"
        />
      </div>
    );
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      {faltando.length ? <h2 className="text-base font-semibold">O que perguntar ao cliente</h2> : null}
      {faltando.map((c) => entrada(c, PERGUNTAS[c], pendencias.find((p) => p.tipo === "conflito" && p.campo === c)?.mensagem))}
      {lidos.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Corrigir um dado já lido</summary>
          <div className="mt-3 flex flex-col gap-3">
            {lidos.map((c) => entrada(c, `${ROTULOS[c]} (lido: ${valorLido(chaves, c)})`))}
          </div>
        </details>
      ) : null}
      {erro ? <p role="alert" className="text-sm text-danger">{erro}</p> : null}
      <button type="submit" disabled={!preenchidas.length || desabilitado} className={`${botao.secundario} self-start`}>
        Procurar de novo com {preenchidas.length > 1 ? "essas respostas" : "essa resposta"}
      </button>
    </form>
  );
}
