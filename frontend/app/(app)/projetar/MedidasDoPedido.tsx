"use client";

import { useState, type FormEvent } from "react";
import { Alerta, botao, campo as estiloCampo } from "@/components/ui";
import {
  correcaoDoValor,
  correcoesInvalidas,
  correcoesPreenchidas,
  descreverEvidencia,
  descreverPendenciaDeLeitura,
  formatarValorDoPedido,
  medidasDoPedido,
  ROTULOS_DO_PEDIDO,
  rotuloDaNatureza,
  rotuloDoRecalculo,
} from "@/lib/pedido";
import type {
  CampoDoPedido,
  CorrecoesDoPedido,
  NaturezaDoValor,
  PedidoRevisavel,
  PendenciaDoPedido,
  ResultadoInvalidado,
  ValorDoPedido,
} from "@/lib/tipos";
import { PERGUNTAS } from "./PerguntasDoPedido";

const PERGUNTAS_DO_PEDIDO: Record<CampoDoPedido, string> = { ...PERGUNTAS, espessura: "Qual a espessura, em m?" };

const TOM_DA_NATUREZA: Record<NaturezaDoValor, string> = {
  declarado: "border-border-input text-muted",
  extraido: "border-border-input text-muted",
  inferido: "border-warning text-warning",
  confirmado: "border-success text-success",
};

function Natureza({ natureza }: { natureza: NaturezaDoValor }) {
  return (
    <span className={`inline-block rounded border px-1.5 text-xs whitespace-nowrap ${TOM_DA_NATUREZA[natureza]}`}>
      {rotuloDaNatureza(natureza)}
    </span>
  );
}

function Evidencia({ valor, anexos }: { valor: ValorDoPedido; anexos: readonly string[] }) {
  const original = `${valor.valor_original}${valor.unidade_original ? ` ${valor.unidade_original}` : ""}`;
  const formatado = formatarValorDoPedido(valor);
  const numero = valor.unidade ? formatado.slice(0, -(valor.unidade.length + 1)) : formatado;
  return (
    <>
      <span className="wrap-anywhere">{descreverEvidencia(valor.origem, anexos)}</span>
      {original !== formatado && original !== numero ? <span className="wrap-anywhere">, escrito como “{original}”</span> : null}
      {valor.origem.trecho ? <span className="mt-0.5 block wrap-anywhere italic">“{valor.origem.trecho}”</span> : null}
    </>
  );
}

/**
 * Medidas do pedido revisável: cada valor com a origem e a natureza. Confirmar, corrigir, escolher entre
 * fontes em conflito e responder lacunas vão juntos numa só revisão, que refaz a busca quando precisa.
 */
export function MedidasDoPedido({
  revisao,
  anexos,
  pendencias = [],
  invalidados = [],
  desabilitado,
  aoEnviar,
}: {
  revisao: PedidoRevisavel;
  anexos: readonly string[];
  pendencias?: PendenciaDoPedido[];
  invalidados?: ResultadoInvalidado[];
  desabilitado: boolean;
  aoEnviar: (correcoes: CorrecoesDoPedido) => void;
}) {
  const { medidas, conflitos, lacunas } = medidasDoPedido(revisao);
  const [respostas, setRespostas] = useState<Partial<Record<CampoDoPedido, string>>>({});
  const [confirmados, setConfirmados] = useState<Set<CampoDoPedido>>(new Set());
  const [escolhas, setEscolhas] = useState<Partial<Record<CampoDoPedido, number>>>({});
  const [corrigindo, setCorrigindo] = useState<Set<CampoDoPedido>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const leituras = pendencias.filter((p) => p.tipo !== "conflito");

  function montar(): CorrecoesDoPedido {
    const correcoes: CorrecoesDoPedido = {};
    for (const campo of confirmados) {
      const valor = revisao.campos[campo];
      if (valor) correcoes[campo] = correcaoDoValor(valor);
    }
    for (const c of conflitos) {
      const escolhido = escolhas[c.campo];
      if (escolhido !== undefined && c.valores[escolhido]) correcoes[c.campo] = correcaoDoValor(c.valores[escolhido]);
    }
    for (const [campo, texto] of Object.entries(respostas) as [CampoDoPedido, string | undefined][]) {
      if (texto?.trim() && (corrigindo.has(campo) || lacunas.includes(campo))) correcoes[campo] = { valor: texto };
    }
    return correcoesPreenchidas(correcoes);
  }

  const correcoes = montar();
  const total = Object.keys(correcoes).length;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!total || desabilitado) return;
    const invalidos = correcoesInvalidas(correcoes);
    if (invalidos.length) {
      setErro(`Não entendi ${invalidos.map((c) => ROTULOS_DO_PEDIDO[c].toLowerCase()).join(", ")}. Informe só o valor, como "1.200" ou "12 m".`);
      return;
    }
    setErro(null);
    aoEnviar(correcoes);
  }

  const alternar = (setter: typeof setConfirmados, campo: CampoDoPedido) =>
    setter((atual) => {
      const novo = new Set(atual);
      if (novo.has(campo)) novo.delete(campo);
      else novo.add(campo);
      return novo;
    });

  const entrada = (campo: CampoDoPedido, rotulo: string) => {
    const id = `medida-${campo}`;
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium">{rotulo}</label>
        <input
          id={id}
          value={respostas[campo] ?? ""}
          onChange={(e) => setRespostas((r) => ({ ...r, [campo]: e.target.value }))}
          className={`${estiloCampo} h-11 w-full`}
          autoComplete="off"
        />
      </div>
    );
  };

  return (
    <form onSubmit={enviar} aria-labelledby="titulo-medidas" className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
      <h2 id="titulo-medidas" className="text-base font-semibold">Medidas do pedido</h2>

      {invalidados.length ? (
        <Alerta tom="warning" titulo="Precisa recalcular">
          <p>{invalidados.map(rotuloDoRecalculo).join(", ")}: esses resultados usavam um valor que mudou.</p>
        </Alerta>
      ) : null}

      {leituras.map((p, posicao) => {
        const { titulo, mensagem } = descreverPendenciaDeLeitura(p, anexos);
        return titulo ? (
          <div key={`${p.tipo}-${posicao}`} className="rounded-md border-l-[3px] border-warning bg-warning-bg px-3 py-2 text-sm">
            <p className="font-medium">{titulo}</p>
            <p className="mt-0.5">{mensagem}</p>
          </div>
        ) : (
          <p key={`${p.tipo}-${posicao}`} className="text-sm text-muted">{mensagem}</p>
        );
      })}

      {conflitos.map((c) => (
        <fieldset key={c.campo} className="flex flex-col gap-2 rounded-md border-l-[3px] border-warning bg-warning-bg px-3 py-2">
          <legend className="sr-only">{ROTULOS_DO_PEDIDO[c.campo]}: escolha a fonte</legend>
          <p className="text-sm font-medium" aria-hidden="true">{ROTULOS_DO_PEDIDO[c.campo]}: as fontes não batem</p>
          <p className="text-sm">{c.mensagem}</p>
          {c.valores.map((v, posicao) => (
            <label key={posicao} className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name={`conflito-${c.campo}`}
                checked={escolhas[c.campo] === posicao}
                onChange={() => setEscolhas((atual) => ({ ...atual, [c.campo]: posicao }))}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span>
                <strong className="tabular-nums">{formatarValorDoPedido(v)}</strong>
                <span className="block text-xs text-muted"><Evidencia valor={v} anexos={anexos} /></span>
              </span>
            </label>
          ))}
        </fieldset>
      ))}

      {lacunas.length ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">O que perguntar ao cliente</h3>
          {lacunas.map((campo) => <div key={campo}>{entrada(campo, PERGUNTAS_DO_PEDIDO[campo])}</div>)}
        </div>
      ) : null}

      {medidas.length ? (
        <ul className="divide-y divide-border border-t border-border">
          {medidas.map(({ campo, valor }) => {
            const confirmar = confirmados.has(campo);
            const editar = corrigindo.has(campo);
            return (
              <li key={campo} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="text-sm text-muted">{ROTULOS_DO_PEDIDO[campo]}</span>
                  <span className="flex items-baseline gap-2">
                    <strong className="tabular-nums wrap-anywhere">{formatarValorDoPedido(valor)}</strong>
                    <Natureza natureza={valor.natureza} />
                  </span>
                </div>
                <p className="text-xs text-muted"><Evidencia valor={valor} anexos={anexos} /></p>
                <div className="flex flex-wrap gap-2">
                  {valor.natureza !== "confirmado" ? (
                    <button
                      type="button"
                      aria-pressed={confirmar}
                      disabled={editar}
                      onClick={() => alternar(setConfirmados, campo)}
                      className={`${botao.pequeno} ${confirmar ? "border-primary bg-primary-soft" : ""}`}
                    >
                      {confirmar ? "Vai ser confirmado" : "Confirmar"}
                      <span className="sr-only"> {ROTULOS_DO_PEDIDO[campo].toLowerCase()}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-expanded={editar}
                    aria-controls={editar ? `corrigir-${campo}` : undefined}
                    onClick={() => {
                      alternar(setCorrigindo, campo);
                      setConfirmados((atual) => {
                        const novo = new Set(atual);
                        novo.delete(campo);
                        return novo;
                      });
                    }}
                    className={botao.pequeno}
                  >
                    {editar ? "Cancelar correção" : "Corrigir"}
                    <span className="sr-only"> {ROTULOS_DO_PEDIDO[campo].toLowerCase()}</span>
                  </button>
                </div>
                {editar ? <div id={`corrigir-${campo}`}>{entrada(campo, `Valor correto de ${ROTULOS_DO_PEDIDO[campo].toLowerCase()}`)}</div> : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {erro ? <p role="alert" className="text-sm text-danger">{erro}</p> : null}
      <button type="submit" disabled={!total || desabilitado} className={`${botao.secundario} self-start`}>
        {total ? `Atualizar o pedido com ${total === 1 ? "essa resposta" : `essas ${total} respostas`}` : "Atualizar o pedido"}
      </button>
    </form>
  );
}
