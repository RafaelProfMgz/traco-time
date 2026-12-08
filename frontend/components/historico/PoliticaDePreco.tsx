"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Alerta, botao, campo, card } from "@/components/ui";
import { consultarAcervo } from "@/lib/api";
import { formatarData } from "@/lib/formato";
import type { FornecedorResumo } from "@/lib/historico";
import {
  DETALHES_DA_FONTE, PREFERIDO_SEM_NOME, ROTULOS_DA_FONTE, fontesNaTela, gravarPolitica, moverFonte, obterPolitica, pedidoDaPolitica, resumoDaPolitica,
  type FonteNaTela, type PoliticaDePreco as Politica,
} from "@/lib/politica-preco";

/** Ordem das fontes de preço e fornecedor preferido da empresa (`/politica-preco`). Gravar exige `empresa:editar`. */
export function PoliticaDePreco({ empresa }: { empresa: string }) {
  const [politica, setPolitica] = useState<Politica | null>(null);
  const [lista, setLista] = useState<FonteNaTela[]>([]);
  const [preferido, setPreferido] = useState("");
  const [fornecedores, setFornecedores] = useState<FornecedorResumo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [salvando, setSalvando] = useState(false);

  function aplicar(p: Politica) {
    setPolitica(p);
    setLista(fontesNaTela(p));
    setPreferido(p.fornecedor_preferido?.id ?? "");
  }

  useEffect(() => {
    const abortar = new AbortController();
    obterPolitica(empresa, abortar.signal)
      .then((p) => !abortar.signal.aborted && aplicar(p))
      .catch((e: unknown) => {
        if (!abortar.signal.aborted) setErro(e instanceof Error ? e.message : "Política de preço indisponível.");
      });
    consultarAcervo<FornecedorResumo[]>(empresa, "/fornecedores", abortar.signal)
      .then((f) => !abortar.signal.aborted && setFornecedores(f))
      .catch(() => undefined);
    return () => abortar.abort();
  }, [empresa]);

  async function salvar() {
    const pedido = pedidoDaPolitica(lista, preferido);
    setSalvo(false);
    if ("erro" in pedido) {
      setErro(pedido.erro);
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      aplicar(await gravarPolitica(empresa, pedido));
      setSalvo(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar a política de preço.");
    } finally {
      setSalvando(false);
    }
  }

  const atual = politica?.fornecedor_preferido;
  const opcoes = [
    ...fornecedores.filter((f) => f.ativo),
    ...(atual && !fornecedores.some((f) => f.id === atual.id && f.ativo)
      ? [{ id: atual.id, razao_social: `${atual.razao_social ?? PREFERIDO_SEM_NOME}${atual.ativo ? "" : " (inativo)"}` }]
      : []),
  ];

  return (
    <details className={`${card} group`}>
      <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span className="font-semibold">Ordem das fontes de preço</span>
        <span className="text-sm text-muted">{politica ? resumoDaPolitica(politica) : "carregando…"}</span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-border px-4 py-4">
        <p className="text-sm text-muted">
          O cálculo de serviços usa a primeira fonte habilitada que tiver preço vigente na data-base. Uma fonte indisponível
          cede à próxima, com aviso na linha. Orçamentos e revisões já gravados mantêm os valores.
        </p>
        {politica ? (
          <>
            <ol className="flex flex-col gap-2" aria-label="Fontes de preço, da preferida à última">
              {lista.map((item, indice) => {
                const rotulo = ROTULOS_DA_FONTE[item.fonte];
                const id = `fonte-${item.fonte}`;
                return (
                  <li key={item.fonte} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                    <span className="w-5 text-right text-sm tabular-nums text-muted">{indice + 1}</span>
                    <input
                      id={id}
                      type="checkbox"
                      checked={item.habilitada}
                      onChange={() => setLista(lista.map((f, i) => (i === indice ? { ...f, habilitada: !f.habilitada } : f)))}
                      className="size-4"
                    />
                    <label htmlFor={id} className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium">{rotulo}</span>
                      <span className="text-xs text-muted">{DETALHES_DA_FONTE[item.fonte]}</span>
                    </label>
                    <button
                      type="button"
                      className={botao.fantasma}
                      disabled={indice === 0}
                      onClick={() => setLista(moverFonte(lista, indice, -1))}
                      aria-label={`Subir ${rotulo}`}
                    >
                      <ArrowUp aria-hidden="true" className="size-4" />
                    </button>
                    <button
                      type="button"
                      className={botao.fantasma}
                      disabled={indice === lista.length - 1}
                      onClick={() => setLista(moverFonte(lista, indice, 1))}
                      aria-label={`Descer ${rotulo}`}
                    >
                      <ArrowDown aria-hidden="true" className="size-4" />
                    </button>
                  </li>
                );
              })}
            </ol>
            <label className="flex max-w-md flex-col gap-1 text-sm font-medium">
              Fornecedor preferido
              <select value={preferido} onChange={(e) => setPreferido(e.target.value)} className={`${campo} h-10 font-normal`}>
                <option value="">Nenhum: fornecedores com a mesma prioridade</option>
                {opcoes.map((f) => (
                  <option key={f.id} value={f.id}>{f.razao_social}</option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={botao.primario} disabled={salvando} onClick={() => void salvar()}>
                {salvando ? "Salvando…" : "Salvar ordem"}
              </button>
              <span className="text-xs text-muted">
                {politica.padrao
                  ? "Nenhuma política salva: vale a ordem padrão."
                  : politica.atualizada_em
                    ? `Salva em ${formatarData(politica.atualizada_em)}.`
                    : null}
              </span>
            </div>
          </>
        ) : null}
        {salvo ? <Alerta tom="success" titulo="Ordem das fontes salva" /> : null}
        {erro ? (
          <Alerta tom="danger" titulo="Política de preço">
            {erro}
          </Alerta>
        ) : null}
      </div>
    </details>
  );
}
