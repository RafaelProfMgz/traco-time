"use client";

import { Fragment, useState } from "react";
import { AvisoHistorico, card, Fonte, NaoIdentificado, Valor } from "@/components/ui";
import { casasDaTaxa, casasDaUnidade, formatarMoeda } from "@/lib/formato";
import { indicadorDaObra } from "@/lib/materiais";
import type { IndicadoresDoQuadro, Material, ResumoEstatistico } from "@/lib/tipos";
import { TabelaRolavel } from "@/components/TabelaRolavel";

function Moeda({ valor }: { valor: number | null | undefined }) {
  if (valor === null || valor === undefined) return <NaoIdentificado />;
  return <span className="tabular-nums">{formatarMoeda(valor)}</span>;
}

function Moda({ r, unidade, casas }: { r: ResumoEstatistico; unidade?: string; casas: number }) {
  if (r.moda === null) return <span className="text-xs text-muted">sem moda</span>;
  return <Valor valor={r.moda} unidade={unidade} casas={casas} />;
}

function Motivo({ texto }: { texto: string }) {
  return <span className="text-xs text-muted">{texto}</span>;
}

/** Indicador histórico do material, lido da API: só existe com denominador pertinente ao serviço. */
function Indicador({ m, indicadores }: { m: Material; indicadores: IndicadoresDoQuadro }) {
  if (indicadores.estado === "carregando") return <Motivo texto="calculando…" />;
  if (indicadores.estado === "indisponivel") return <Motivo texto="indicador indisponível" />;
  const i = indicadores.porChave.get(m.chave);
  if (!i) return <NaoIdentificado />;
  if (i.indicador === null || !i.unidade_indicador) return <Motivo texto={i.motivo ?? "sem indicador"} />;
  return (
    <span className="inline-flex flex-col items-end">
      <Valor valor={Number(i.indicador)} unidade={i.unidade_indicador} casas={casasDaTaxa(m.unidade)} />
      <span className="text-xs text-muted">
        n = {i.amostra}
        {i.dispersao ? ` · ${Number(i.dispersao.minimo).toLocaleString("pt-BR")} a ${Number(i.dispersao.maximo).toLocaleString("pt-BR")}` : ""}
      </span>
    </span>
  );
}

function IndicadorDaObra({ m, obraId, indicadores }: { m: Material; obraId: string; indicadores: IndicadoresDoQuadro }) {
  if (indicadores.estado !== "pronto") return null;
  const i = indicadores.porChave.get(m.chave);
  const daObra = i ? indicadorDaObra(i, obraId) : null;
  if (!i || !daObra) return <span className="text-xs text-muted">—</span>;
  if (daObra.valor === null) return <Motivo texto={daObra.motivo} />;
  return <Valor valor={daObra.valor} unidade={i.unidade_indicador ?? undefined} casas={casasDaTaxa(m.unidade)} />;
}

/** Histórico de materiais dos semelhantes (M11) com estatísticas (M12). */
export function QuadroMateriais({
  materiais,
  indicadores,
  comAviso = true,
}: {
  materiais: Material[];
  indicadores: IndicadoresDoQuadro;
  comAviso?: boolean;
}) {
  const [aberto, setAberto] = useState<string | null>(null);
  const [todosNoCelular, setTodosNoCelular] = useState(false);
  const [estatisticas, setEstatisticas] = useState(false);
  const VISIVEIS_NO_CELULAR = 6;

  if (materiais.length === 0) {
    return (
      <div className={`${card} p-4`}>
        <p className="font-semibold">Nenhum material para mostrar</p>
        <p className="mt-1 text-muted">Selecione uma obra com materiais disponíveis na aba Ranking.</p>
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-3">
      {comAviso ? <AvisoHistorico /> : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          aria-pressed={estatisticas}
          onClick={() => setEstatisticas(!estatisticas)}
          className="min-h-11 rounded-md border border-border-input bg-surface px-4 font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @3xl:min-h-8"
        >
          {estatisticas ? "Ocultar estatísticas" : "Ver estatísticas"}
        </button>
        <p className="text-xs text-muted">
          “Típico” é a mediana: o valor do meio entre as obras, pouco afetado por valores extremos.
          {estatisticas ? " A média soma tudo e divide pelo número de obras; a moda é o valor que mais se repete." : ""}
        </p>
      </div>

      {/* Em espaços estreitos, cada material tem um cartão com dados e fontes por obra. */}
      <ul className="flex flex-col gap-2 @3xl:hidden">
        {(todosNoCelular ? materiais : materiais.slice(0, VISIVEIS_NO_CELULAR)).map((m) => {
          const casas = casasDaUnidade(m.unidade);
          const expandido = aberto === m.chave;
          const idDetalhe = `detalhe-${m.chave.replace(/[^a-z0-9]/gi, "")}`;
          return (
            <li key={m.chave} className={`${card} overflow-hidden`}>
              <button
                type="button"
                aria-expanded={expandido}
                aria-controls={idDetalhe}
                onClick={() => setAberto(expandido ? null : m.chave)}
                className="flex min-h-11 w-full items-start justify-between gap-3 p-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-primary">{m.descricao}</span>
                  <span className="block text-xs text-muted">
                    {m.unidade} · usado em {m.quantidade.n} {m.quantidade.n === 1 ? "obra" : "obras"}
                    {m.quantidade.n === 1 ? <span className="text-warning"> · sem base estatística</span> : null}
                  </span>
                </span>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`mt-0.5 size-5 shrink-0 text-muted transition-transform duration-200 ease-out ${expandido ? "rotate-180" : ""}`}>
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border px-3 py-2 text-sm">
                <dt className="text-muted">Quantidade típica</dt>
                <dd className="text-right"><Valor valor={m.quantidade.mediana} unidade={m.unidade} casas={casas} /></dd>
                <dt className="text-muted">Indicador histórico</dt>
                <dd className="text-right">
                  <Indicador m={m} indicadores={indicadores} />
                </dd>
                <dt className="text-muted">Custo típico</dt>
                <dd className="text-right">{m.custo ? <Moeda valor={m.custo.mediana} /> : <NaoIdentificado />}</dd>
                <dt className="text-muted">Faixa de custo</dt>
                <dd className="text-right whitespace-nowrap">
                  {m.custo ? <><Moeda valor={m.custo.min} /> – <Moeda valor={m.custo.max} /></> : <NaoIdentificado />}
                </dd>
                {estatisticas ? (
                  <>
                    <dt className="text-muted">Quantidade média</dt>
                    <dd className="text-right"><Valor valor={m.quantidade.media} unidade={m.unidade} casas={casas} /></dd>
                    <dt className="text-muted">Quantidade mais repetida</dt>
                    <dd className="text-right"><Moda r={m.quantidade} unidade={m.unidade} casas={casas} /></dd>
                    {m.custo ? (
                      <>
                        <dt className="text-muted">Custo mais repetido</dt>
                        <dd className="text-right">{m.custo.moda === null ? "sem moda" : <Moeda valor={m.custo.moda} />}</dd>
                      </>
                    ) : null}
                  </>
                ) : null}
              </dl>
              {expandido ? (
                <ul id={idDetalhe} aria-label={`Uso de ${m.descricao} em cada obra`} className="divide-y divide-border border-t border-border bg-background">
                  {m.usos.map((u) => (
                    <li key={`${u.obraId}-${u.origem.linha}`} className="flex flex-col gap-1 px-3 py-2 text-sm">
                      <p className="font-medium">{u.obraNome}</p>
                      <p className="text-xs text-muted">
                        {u.descricaoOriginal} ({u.unidadeOriginal}{u.unidadeOriginal !== m.unidade ? ` → ${m.unidade}` : ""})
                      </p>
                      <p className="flex flex-wrap justify-between gap-x-3">
                        <Valor valor={u.quantidade} unidade={m.unidade} casas={casas} />
                        <IndicadorDaObra m={m} obraId={u.obraId} indicadores={indicadores} />
                        <span>
                          <Moeda valor={u.custoUnitario} />
                          {u.custoUnitario !== null && u.ano !== null ? <span className="text-xs text-muted"> ({u.ano})</span> : null}
                        </span>
                      </p>
                      <Fonte {...u.origem} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>

      {!todosNoCelular && materiais.length > VISIVEIS_NO_CELULAR ? (
        <button
          type="button"
          onClick={() => setTodosNoCelular(true)}
          className="min-h-11 rounded-md border border-border-input bg-surface px-4 font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @3xl:hidden"
        >
          Mostrar todos os {materiais.length} materiais
        </button>
      ) : null}

      <TabelaRolavel rotulo="Materiais do orçamento" className="hidden @3xl:block">
        <table className={`w-full ${estatisticas ? "min-w-[75rem]" : "min-w-[56rem]"} text-left`}>
          <thead className="bg-surface-muted text-xs tracking-wide text-muted uppercase">
            <tr>
              <th className="h-10 px-3 font-medium">Material</th>
              <th className="h-10 px-3 text-right font-medium">Obras</th>
              <th className="h-10 px-3 text-right font-medium">Quantidade típica</th>
              <th className="h-10 px-3 text-right font-medium">Indicador histórico</th>
              <th className="h-10 px-3 text-right font-medium">Custo típico</th>
              <th className="h-10 px-3 text-right font-medium">Faixa de custo</th>
              {estatisticas ? (
                <>
                  <th className="h-10 px-3 text-right font-medium">Quantidade média</th>
                  <th className="h-10 px-3 text-right font-medium">Quantidade mais repetida</th>
                  <th className="h-10 px-3 text-right font-medium">Custo mais repetido</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {materiais.map((m) => {
              const casas = casasDaUnidade(m.unidade);
              const expandido = aberto === m.chave;
              return (
                <Fragment key={m.chave}>
                  <tr className="border-t border-border hover:bg-surface-muted">
                    <td className="h-10 px-3">
                      <button
                        type="button"
                        aria-expanded={expandido}
                        onClick={() => setAberto(expandido ? null : m.chave)}
                        className="flex min-h-6 items-center gap-2 text-left font-medium text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <span aria-hidden="true" className="w-3 font-mono">
                          {expandido ? "−" : "+"}
                        </span>
                        {m.descricao}
                        <span className="text-xs font-normal text-muted">({m.unidade})</span>
                      </button>
                      {m.quantidade.n === 1 ? (
                        <span className="ml-5 text-xs text-warning">n = 1: sem base estatística</span>
                      ) : null}
                    </td>
                    <td className="h-10 px-3 text-right tabular-nums">{m.quantidade.n}</td>
                    <td className="h-10 px-3 text-right">
                      <Valor valor={m.quantidade.mediana} unidade={m.unidade} casas={casas} />
                    </td>
                    <td className="h-10 px-3 text-right">
                      <Indicador m={m} indicadores={indicadores} />
                    </td>
                    <td className="h-10 px-3 text-right">{m.custo ? <Moeda valor={m.custo.mediana} /> : <NaoIdentificado />}</td>
                    <td className="h-10 px-3 text-right whitespace-nowrap">
                      {m.custo ? (
                        <>
                          <Moeda valor={m.custo.min} /> – <Moeda valor={m.custo.max} />
                        </>
                      ) : (
                        <NaoIdentificado />
                      )}
                    </td>
                    {estatisticas ? (
                      <>
                        <td className="h-10 px-3 text-right">
                          <Valor valor={m.quantidade.media} unidade={m.unidade} casas={casas} />
                        </td>
                        <td className="h-10 px-3 text-right">
                          <Moda r={m.quantidade} unidade={m.unidade} casas={casas} />
                        </td>
                        <td className="h-10 px-3 text-right">
                          {m.custo ? (
                            m.custo.moda === null ? <span className="text-xs text-muted">sem moda</span> : <Moeda valor={m.custo.moda} />
                          ) : (
                            <NaoIdentificado />
                          )}
                        </td>
                      </>
                    ) : null}
                  </tr>
                  {expandido ? (
                    <tr className="border-t border-border bg-background">
                      <td colSpan={estatisticas ? 9 : 6} className="px-3 py-3">
                        <table className="w-full text-left">
                          <caption className="sr-only">Uso de {m.descricao} em cada obra</caption>
                          <thead className="text-xs text-muted">
                            <tr>
                              <th className="px-2 py-1 font-medium">Obra</th>
                              <th className="px-2 py-1 font-medium">Como está na planilha</th>
                              <th className="px-2 py-1 text-right font-medium">Quantidade</th>
                              <th className="px-2 py-1 text-right font-medium">Indicador da obra</th>
                              <th className="px-2 py-1 text-right font-medium">Custo unit.</th>
                              <th className="px-2 py-1 font-medium">Origem</th>
                            </tr>
                          </thead>
                          <tbody>
                            {m.usos.map((u) => (
                              <tr key={`${u.obraId}-${u.origem.linha}`} className="border-t border-border">
                                <td className="px-2 py-1.5">{u.obraNome}</td>
                                <td className="px-2 py-1.5 text-xs">
                                  {u.descricaoOriginal}{" "}
                                  <span className="text-muted">
                                    ({u.unidadeOriginal}
                                    {u.unidadeOriginal !== m.unidade ? ` → ${m.unidade}` : ""})
                                  </span>
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  <Valor valor={u.quantidade} unidade={m.unidade} casas={casas} />
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  <IndicadorDaObra m={m} obraId={u.obraId} indicadores={indicadores} />
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  <Moeda valor={u.custoUnitario} />
                                  {u.custoUnitario !== null && u.ano !== null ? (
                                    <span className="text-xs text-muted"> ({u.ano})</span>
                                  ) : null}
                                </td>
                                <td className="px-2 py-1.5">
                                  <Fonte {...u.origem} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </TabelaRolavel>
      <p className="text-xs text-muted">
        Custos sem correção monetária: o ano de cada custo aparece no detalhe do material. A moda compara
        quantidades com 2 casas e custos ao centavo. O indicador histórico só existe com um denominador pertinente
        ao serviço (área de piso, volume de concreto ou número de peças); custo fixo de mobilização não é extrapolado.
      </p>
    </div>
  );
}
