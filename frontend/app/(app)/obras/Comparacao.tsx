"use client";

import { CircleHelp, Equal, EqualNot, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Carregando } from "@/components/historico/comum";
import { Alerta, AvisoHistorico, botao, campo, card, NaoIdentificado, Texto, Valor } from "@/components/ui";
import { useConsultaAcervo, type ObraDoAcervo } from "@/lib/acervo";
import { useParametrosUrl } from "@/hooks/use-parametro-url";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import {
  agruparItens,
  diferencaPct,
  lerIds,
  MAXIMO_COMPARACAO,
  MINIMO_COMPARACAO,
  obrasComItem,
  situacaoDoCampo,
  situacaoDoItem,
  type SituacaoDoCampo,
} from "@/lib/comparacao";
import { casasDaUnidade, formatarNumero } from "@/lib/formato";
import { rotas } from "@/lib/rotas";
import { obterObra } from "@/lib/servico";
import type { Obra } from "@/lib/tipos";
import { TabelaRolavel } from "@/components/TabelaRolavel";

type Carregada = { id: string; obra: Obra | null; erro?: string };
type Consulta = { chave: string; obras: Carregada[] };

const ROTULO_SITUACAO: Record<SituacaoDoCampo, string> = {
  iguais: "Iguais",
  diferem: "Diferem",
  incompleto: "Dado ausente em alguma obra",
  ausente: "Não identificado",
};

const ICONE_SITUACAO: Record<SituacaoDoCampo, typeof Equal> = { iguais: Equal, diferem: EqualNot, incompleto: CircleHelp, ausente: CircleHelp };

/** Marca discreta ao lado do nome do dado: símbolo e texto juntos (a cor nunca é o único sinal). */
function MarcaSituacao({ situacao }: { situacao: SituacaoDoCampo }) {
  const Icone = ICONE_SITUACAO[situacao];
  return (
    <span className={`mt-1 flex items-center gap-1.5 text-xs font-normal ${situacao === "diferem" ? "text-foreground" : "text-muted"}`}>
      <span
        aria-hidden="true"
        className={`inline-grid size-4 place-items-center rounded-sm border ${situacao === "diferem" ? "border-primary bg-primary text-primary-foreground" : "border-border-input"}`}
      >
        <Icone className="size-3" strokeWidth={2.5} />
      </span>
      {ROTULO_SITUACAO[situacao]}
    </span>
  );
}

type Campo = {
  rotulo: string;
  /** Valor comparável (texto ou número); nulo = não identificado. */
  valor: (o: Obra) => string | number | null;
  mostrar: (o: Obra) => ReactNode;
  numerico?: boolean;
  /** Número sem sentido em percentual (ano): compara, mas não mostra variação. */
  semVariacao?: boolean;
};

const texto = (v: string | null) => (v && v !== "não identificado" ? v : null);

const CAMPOS: Campo[] = [
  { rotulo: "Tipologia", valor: (o) => texto(o.tipologia), mostrar: (o) => <Texto valor={texto(o.tipologia)} /> },
  {
    rotulo: "Localização",
    valor: (o) => (o.cidade || o.uf ? [o.cidade, o.uf].filter(Boolean).join("/") : null),
    mostrar: (o) => (o.cidade || o.uf ? [o.cidade, o.uf].filter(Boolean).join("/") : <NaoIdentificado />),
  },
  { rotulo: "Ano", valor: (o) => o.ano, mostrar: (o) => (o.ano === null ? <NaoIdentificado /> : <span className="tabular-nums">{o.ano}</span>), numerico: true, semVariacao: true },
  { rotulo: "Comprimento", valor: (o) => o.comprimento, mostrar: (o) => <Valor valor={o.comprimento} unidade="m" />, numerico: true },
  { rotulo: "Largura", valor: (o) => o.largura, mostrar: (o) => <Valor valor={o.largura} unidade="m" />, numerico: true },
  { rotulo: "Altura", valor: (o) => o.altura, mostrar: (o) => <Valor valor={o.altura} unidade="m" />, numerico: true },
  { rotulo: "Área construída", valor: (o) => o.area, mostrar: (o) => <Valor valor={o.area} unidade="m²" />, numerico: true },
  { rotulo: "Capacidade", valor: (o) => o.capacidade, mostrar: (o) => <Valor valor={o.capacidade} unidade="t" casas={0} />, numerico: true },
  { rotulo: "Fundação", valor: (o) => o.fundacao, mostrar: (o) => <Texto valor={o.fundacao} /> },
];

function Variacao({ valor, base, nomeBase }: { valor: number | null; base: number | null; nomeBase: string }) {
  const pct = diferencaPct(valor, base);
  if (pct === null || Math.round(Math.abs(pct)) === 0) return null;
  return (
    <span title={`em relação a ${nomeBase}`} className="ml-2 inline-flex rounded-sm bg-primary-soft px-1.5 py-px text-xs font-semibold text-primary-text tabular-nums">
      {pct > 0 ? "+" : "−"}
      {formatarNumero(Math.abs(pct), 0)}%<span className="sr-only"> em relação a {nomeBase}</span>
    </span>
  );
}

const celula = "px-3 py-2 align-top";

/** Comparação lado a lado no painel largo (?comparar=1,2). */
export function Comparacao({ valor }: { valor: string }) {
  const { escrever } = useParametrosUrl();
  const empresa = empresaAtiva(useSessao());
  const empresaId = empresa?.id;
  const ids = useMemo(() => lerIds(valor), [valor]);
  const chaveIds = ids.join(",");
  const lista = useConsultaAcervo<ObraDoAcervo[]>(empresaId, "/referencias");
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [escolha, setEscolha] = useState("");
  const [soComuns, setSoComuns] = useState(true);

  const chave = `${empresaId ?? ""}:${chaveIds}`;

  useEffect(() => {
    if (!empresaId || ids.length === 0) return;
    let ativo = true;
    Promise.all(
      ids.map((id): Promise<Carregada> =>
        obterObra(empresaId, id).then(
          (obra) => ({ id, obra }),
          (e: unknown) => ({ id, obra: null, erro: e instanceof Error ? e.message : "Erro ao carregar a obra." }),
        ),
      ),
    ).then((obras) => {
      if (ativo) setConsulta({ chave, obras });
    });
    return () => {
      ativo = false;
    };
  }, [chave, empresaId, ids]);

  const atual = consulta?.chave === chave ? consulta.obras : null;
  const todas = useMemo(() => (lista && "dados" in lista ? lista.dados : []), [lista]);
  const disponiveis = useMemo(
    () =>
      todas
        .filter((o) => !ids.includes(String(o.id)))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true })),
    [todas, ids],
  );

  const irPara = (novos: string[]) => escrever({ comparar: novos.join(",") });
  const adicionar = () => {
    if (!escolha || ids.length >= MAXIMO_COMPARACAO) return;
    irPara([...ids, escolha]);
    setEscolha("");
  };

  const obras = useMemo(() => (atual ?? []).flatMap((c) => (c.obra ? [c.obra] : [])), [atual]);
  const itens = useMemo(() => agruparItens(obras), [obras]);
  const itensVisiveis = soComuns ? itens.filter((i) => obrasComItem(i) > 1) : itens;
  const podeComparar = obras.length >= MINIMO_COMPARACAO;

  return (
    <div className="flex flex-col gap-5">
      {!empresaId ? null : (
        <section aria-label="Obras comparadas" className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm font-medium">
            Adicionar obra
            <select
              value={escolha}
              onChange={(e) => setEscolha(e.target.value)}
              disabled={ids.length >= MAXIMO_COMPARACAO || !lista || "erro" in lista}
              className={`${campo} h-11 font-normal disabled:opacity-50`}
            >
              <option value="">{ids.length >= MAXIMO_COMPARACAO ? `Limite de ${MAXIMO_COMPARACAO} obras` : "Escolha uma obra"}</option>
              {disponiveis.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nome}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={adicionar} disabled={!escolha} className={botao.secundario}>
            Adicionar
          </button>
          <p aria-live="polite" className="text-sm text-muted">
            {ids.length} de {MAXIMO_COMPARACAO} obras
          </p>
        </section>
      )}

      {lista && "erro" in lista ? (
        <Alerta tom="danger" titulo="Lista de obras indisponível">
          {lista.erro}
        </Alerta>
      ) : null}

      {ids.length === 0 ? (
        <p className={`${card} p-6 text-muted`}>
          Nenhuma obra escolhida. Selecione de {MINIMO_COMPARACAO} a {MAXIMO_COMPARACAO} obras acima ou marque-as na lista de obras.
        </p>
      ) : !empresaId ? null : !atual ? (
        <Carregando rotulo="Carregando obras…" />
      ) : (
        <>
          <AvisoHistorico compacto />
          {atual.some((c) => !c.obra) ? (
            <Alerta tom="danger" titulo="Algumas obras não puderam ser carregadas">
              <ul className="list-disc pl-5">
                {atual
                  .filter((c) => !c.obra)
                  .map((c) => (
                    <li key={c.id}>
                      Obra {c.id}: {c.erro}{" "}
                      <button type="button" onClick={() => irPara(ids.filter((i) => i !== c.id))} className="inline-flex min-h-10 items-center text-primary underline">
                        Remover
                      </button>
                    </li>
                  ))}
              </ul>
            </Alerta>
          ) : null}
          {!podeComparar ? (
            <p className={`${card} p-6 text-muted`}>Escolha pelo menos {MINIMO_COMPARACAO} obras para ver a comparação.</p>
          ) : (
            <>
              <p className="-mb-2 text-sm text-muted">Percentuais comparam cada obra com a primeira coluna que tem o dado.</p>
              <TabelaRolavel rotulo="Comparação dos dados do projeto entre as obras escolhidas">
                <table className="w-full min-w-[40rem] text-left text-sm">
                  <caption className="sr-only">Comparação dos dados do projeto entre as obras escolhidas</caption>
                  <thead className="bg-surface-muted">
                    <tr>
                      <th scope="col" className="sticky left-0 z-[1] h-10 w-32 bg-surface-muted px-3 text-xs font-medium text-muted sm:w-48">
                        Dado
                      </th>
                      {obras.map((o) => (
                        <th key={o.id} scope="col" className="px-3 py-2 align-top">
                          <span className="flex items-start justify-between gap-2">
                            <Link href={rotas.obras({ id: o.id })} scroll={false} className="flex min-h-10 items-center font-semibold text-foreground underline decoration-primary-text underline-offset-4">
                              {o.nome}
                            </Link>
                            <button
                              type="button"
                              onClick={() => irPara(ids.filter((i) => i !== o.id))}
                              aria-label={`Remover ${o.nome} da comparação`}
                              title="Remover da comparação"
                              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <X aria-hidden="true" className="size-4" />
                            </button>
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {CAMPOS.map((c) => {
                      const valores = obras.map(c.valor);
                      const situacao = situacaoDoCampo(valores);
                      const base = c.numerico ? (valores.find((v) => typeof v === "number") as number | undefined) : undefined;
                      const baseNome = base === undefined ? "" : obras[valores.findIndex((v) => v === base)].nome;
                      return (
                        <tr key={c.rotulo} className="border-t border-border">
                          <th scope="row" className={`${celula} sticky left-0 z-[1] bg-surface font-medium`}>
                            {c.rotulo}
                            <MarcaSituacao situacao={situacao} />
                          </th>
                          {obras.map((o, i) => (
                            <td key={o.id} className={`${celula} ${situacao === "iguais" ? "text-muted" : ""}`}>
                              {c.mostrar(o)}
                              {situacao === "diferem" && c.numerico && !c.semVariacao && base !== undefined && valores[i] !== base ? (
                                <Variacao valor={valores[i] as number | null} base={base} nomeBase={baseNome} />
                              ) : null}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                    <tr className="border-t border-border">
                      <th scope="row" className={`${celula} sticky left-0 z-[1] bg-surface font-medium`}>
                        Itens de planilha
                      </th>
                      {obras.map((o) => (
                        <td key={o.id} className={`${celula} tabular-nums`}>
                          {o.itens.length === 0 ? <NaoIdentificado /> : o.itens.length}
                        </td>
                      ))}
                    </tr>
                    <tr className="border-t border-border">
                      <th scope="row" className={`${celula} sticky left-0 z-[1] bg-surface font-medium`}>
                        Fonte
                      </th>
                      {obras.map((o) => (
                        <td key={o.id} className={`${celula} text-xs text-muted`}>
                          {o.arquivo ? <span className="font-mono">{o.arquivo}</span> : <NaoIdentificado />}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </TabelaRolavel>

              <section aria-labelledby="itens-comparados" className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 id="itens-comparados" className="text-lg">
                    Itens de planilha ({itensVisiveis.length})
                  </h3>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" checked={soComuns} onChange={(e) => setSoComuns(e.target.checked)} className="size-4" />
                    Só itens presentes em mais de uma obra
                  </label>
                </div>
                {itensVisiveis.length === 0 ? (
                  <p className={`${card} p-4 text-sm text-muted`}>
                    {itens.length === 0
                      ? "Nenhuma das obras tem itens de planilha com quantidade revisada."
                      : "Nenhum item aparece em mais de uma obra. Desmarque o filtro para ver todos."}
                  </p>
                ) : (
                  <TabelaRolavel rotulo="Quantidades dos itens de planilha por obra">
                    <table className="w-full min-w-[40rem] text-left text-sm">
                      <caption className="sr-only">Quantidades dos itens de planilha por obra</caption>
                      <thead className="bg-surface-muted text-xs text-muted">
                        <tr>
                          <th scope="col" className="sticky left-0 z-[1] h-10 bg-surface-muted px-3 font-medium">Item</th>
                          {obras.map((o) => (
                            <th key={o.id} scope="col" className="px-3 font-medium">{o.nome}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {itensVisiveis.map((linha) => {
                          const situacao = situacaoDoItem(linha);
                          return (
                            <tr key={linha.chave} className="border-t border-border">
                              <th scope="row" className={`${celula} sticky left-0 z-[1] bg-surface font-normal`}>
                                {linha.descricao}
                                {situacao === "diferem" ? <MarcaSituacao situacao="diferem" /> : null}
                              </th>
                              {linha.porObra.map((qs, i) => (
                                <td key={obras[i].id} className={celula}>
                                  {qs.length === 0 ? (
                                    <span className="text-xs text-muted italic">sem este item na planilha</span>
                                  ) : (
                                    qs.map((q, k) => (
                                      <span key={k} className="block">
                                        <Valor valor={q.quantidade} unidade={linha.unidade} casas={casasDaUnidade(linha.unidade)} />
                                        <span className="block text-xs text-muted">
                                          aba {q.aba}, linha {q.linha}
                                        </span>
                                      </span>
                                    ))
                                  )}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TabelaRolavel>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
