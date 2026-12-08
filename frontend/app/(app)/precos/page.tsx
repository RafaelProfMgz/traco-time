"use client";

import { FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import {
  AvisoPendentes, Carregando, Moeda, Numero, SeloRevisao, casasPara,
} from "@/components/historico/comum";
import { FraseGuia } from "@/components/guia/FraseGuia";
import { DialogoImportar } from "@/components/historico/DialogoImportar";
import { ImportarPrecos } from "@/components/historico/ImportarPrecos";
import { PainelPreco } from "@/components/historico/PainelPreco";
import { PoliticaDePreco } from "@/components/historico/PoliticaDePreco";
import { Alerta, botao, campo, card, Texto } from "@/components/ui";
import { consultarAcervo } from "@/lib/api";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { formatarData } from "@/lib/formato";
import type { PaginaPrecos, PrecoDetalhe } from "@/lib/historico";
import { rotas } from "@/lib/rotas";

const POR_PAGINA = 50;

const CATEGORIAS: Record<string, string> = {
  material: "Material",
  mao_de_obra: "Mão de obra",
  equipamento: "Equipamento",
  verba: "Verba",
  eletromecanica: "Eletromecânica",
};

function ImportarTabela({ primario = false }: { primario?: boolean }) {
  return (
    <Link href={rotas.precos({ importar: true })} scroll={false} className={primario ? botao.primario : botao.secundario}>
      <FileSpreadsheet aria-hidden="true" className="size-4" />
      Importar tabela de preços
    </Link>
  );
}

export default function Precos() {
  return (
    <Suspense fallback={<Carregando rotulo="Carregando preços…" />}>
      <TabelaDePrecos />
    </Suspense>
  );
}

function TabelaDePrecos() {
  const empresa = empresaAtiva(useSessao());
  const [busca, setBusca] = useState("");
  const [termo, setTermo] = useState("");
  const [categoria, setCategoria] = useState("");
  const [pagina, setPagina] = useState(0);
  const [dados, setDados] = useState<PaginaPrecos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<number | null>(null);

  function aoRevisar(revisado: PrecoDetalhe) {
    setDados((d) =>
      d
        ? {
            ...d,
            itens: d.itens.map((p) =>
              p.id === revisado.id
                ? { ...p, status: revisado.status, descricao: revisado.descricao, unidade: revisado.unidade,
                    preco_unitario: revisado.preco_unitario, centro_custo_codigo: revisado.centro_custo_codigo }
                : p,
            ),
          }
        : d,
    );
  }

  useEffect(() => {
    if (!empresa) return;
    const abortar = new AbortController();
    const parametros = new URLSearchParams({ limite: String(POR_PAGINA), deslocamento: String(pagina * POR_PAGINA) });
    if (termo) parametros.set("busca", termo);
    if (categoria) parametros.set("categoria", categoria);
    consultarAcervo<PaginaPrecos>(empresa.id, `/precos?${parametros}`, abortar.signal)
      .then((d) => {
        if (!abortar.signal.aborted) {
          setDados(d);
          setErro(null);
        }
      })
      .catch((e: unknown) => {
        if (!abortar.signal.aborted) setErro(e instanceof Error ? e.message : "Tabela de preços indisponível.");
      });
    return () => abortar.abort();
  }, [empresa, termo, categoria, pagina]);

  const pendentes = dados ? dados.itens.filter((p) => p.status === "pendente").length : 0;
  const paginas = dados ? Math.ceil(dados.total / POR_PAGINA) : 0;

  return (
    <>
      <title>Tabela de preços | TRAÇO</title>
      <FraseGuia
        titulo={
          !dados || dados.total === 0 || termo || categoria
            ? "Tabela de preços"
            : pendentes > 0
              ? "Há preços aguardando revisão."
              : `${dados.total} ${dados.total === 1 ? "preço" : "preços"} na tabela.`
        }
        texto="Preços unitários usados em orçamentos (com a planilha de origem) e preços cadastrados por fornecedor. Referência histórica: confira a data antes de usar."
        acoes={empresa ? <ImportarTabela primario={!dados || dados.total === 0} /> : null}
      />

      {empresa ? <PoliticaDePreco key={empresa.id} empresa={empresa.id} /> : null}

      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <form
          role="search"
          className="flex flex-col gap-2 sm:flex-row sm:items-end xl:flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setPagina(0);
            setTermo(busca.trim());
          }}
        >
          <label className="flex w-full flex-col gap-1 text-sm font-medium sm:max-w-md">
            Buscar item ou centro de custo
            <span className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Ex.: aço CA-50, carpinteiro, 601"
                className={`${campo} h-10 w-full pl-9 font-normal`}
              />
            </span>
          </label>
          <button type="submit" className={botao.secundario}>
            Buscar
          </button>
        </form>
        <div role="group" aria-label="Categoria" className="inline-flex flex-wrap self-start rounded-lg border border-border-input bg-surface p-1 xl:self-auto">
          {[["", "Todas"], ...Object.entries(CATEGORIAS)].map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              aria-pressed={categoria === valor}
              onClick={() => {
                setPagina(0);
                setCategoria(valor);
              }}
              className={`inline-flex min-h-9 items-center rounded px-3 text-sm font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[759px]:min-h-10 ${
                categoria === valor ? "bg-primary-soft text-primary-text" : "text-muted hover:bg-surface-muted hover:text-foreground"
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>
      </div>

      {!empresa ? null : erro ? (
        <Alerta tom="danger" titulo="Tabela de preços indisponível">
          {erro}
        </Alerta>
      ) : !dados ? (
        <Carregando rotulo="Carregando preços…" />
      ) : dados.total === 0 ? (
        termo || categoria ? (
          <p className={`${card} p-6 text-muted`}>Nenhum preço com esses filtros.</p>
        ) : (
          <div className={`${card} flex flex-col items-start gap-3 p-6`}>
            <p className="text-muted">Nenhum preço importado nesta empresa. Importe uma tabela de preços em CSV ou Excel.</p>
            <ImportarTabela primario />
          </div>
        )
      ) : (
        <>
          <AvisoPendentes quantidade={pendentes} />
          <p aria-live="polite" className="text-sm text-muted">
            {dados.total} preços
          </p>
          <div className={`${card} overflow-hidden max-[759px]:border-0 max-[759px]:bg-transparent`}>
            <table className="tabela-cartoes w-full text-left text-sm">
              <caption className="sr-only">Tabela de preços</caption>
              <thead className="bg-surface-muted text-xs whitespace-nowrap text-muted">
                <tr>
                  <th scope="col" className="h-10 px-3 font-medium">Item</th>
                  <th scope="col" className="h-10 px-3 font-medium">Categoria</th>
                  <th scope="col" className="h-10 px-3 font-medium">CC</th>
                  <th scope="col" className="h-10 px-3 text-right font-medium">Preço unitário</th>
                  <th scope="col" className="h-10 px-3 text-right font-medium">Qtd no orçamento</th>
                  <th scope="col" className="h-10 px-3 font-medium">Fonte</th>
                  <th scope="col" className="h-10 px-3 font-medium">Revisão</th>
                </tr>
              </thead>
              <tbody>
                {dados.itens.map((p, i) => (
                  <tr key={`${p.fonte}-${p.origem?.linha ?? i}-${p.descricao}-${p.vigente_desde ?? ""}`} className="border-t border-border align-top">
                    <td data-label="Item" className="px-3 py-1.5">
                      {p.id !== null ? (
                        <button
                          type="button"
                          onClick={() => setAberto(p.id)}
                          className="inline-flex min-h-6 items-center text-left font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          {p.descricao}
                        </button>
                      ) : (
                        p.descricao
                      )}
                      {p.unidade ? <span className="text-muted"> ({p.unidade})</span> : null}
                    </td>
                    <td data-label="Categoria" className="px-3 py-1.5"><Texto valor={p.categoria ? (CATEGORIAS[p.categoria] ?? p.categoria) : null} /></td>
                    <td data-label="CC" className="px-3 py-1.5 font-mono text-xs">{p.centro_custo_codigo ?? ""}</td>
                    <td data-label="Preço unitário" className="px-3 py-1.5 text-right font-medium whitespace-nowrap"><Moeda valor={p.preco_unitario} /></td>
                    <td data-label="Qtd no orçamento" className="px-3 py-1.5 text-right">
                      {p.fonte === "planilha" ? <Numero valor={p.quantidade} casas={casasPara(p.quantidade)} /> : null}
                    </td>
                    <td data-label="Fonte" className="px-3 py-1.5">
                      {p.origem ? (
                        <CelulaFonte principal={<span className="font-mono">{p.origem.nome_arquivo}</span>} detalhe={`aba ${p.origem.aba} · linha ${p.origem.linha}`} titulo={p.origem.coluna ? `coluna ${p.origem.coluna}` : undefined} />
                      ) : p.importacao ? (
                        <CelulaFonte principal={<span className="font-mono">{p.importacao.nome_arquivo}</span>} detalhe={`${p.importacao.aba ? `aba ${p.importacao.aba} · ` : ""}linha ${p.importacao.linha} · importado`} />
                      ) : (
                        <CelulaFonte principal={p.fornecedor} detalhe={`desde ${p.vigente_desde ? formatarData(p.vigente_desde) : "data não identificada"}`} />
                      )}
                    </td>
                    <td data-label="Revisão" className="px-3 py-1.5">
                      {p.status ? <SeloRevisao status={p.status} /> : <span className="text-xs text-muted">cadastro</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            Clique no item da planilha para ver a linha de origem e revisar (aprovar, corrigir ou rejeitar). Preços de
            fornecedor são cadastro e não passam por revisão.
          </p>
          {paginas > 1 ? (
            <nav aria-label="Páginas da tabela de preços" className="flex items-center gap-2">
              <button type="button" className={botao.pequeno} disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>
                Anterior
              </button>
              <span className="text-sm tabular-nums">
                Página {pagina + 1} de {paginas}
              </span>
              <button type="button" className={botao.pequeno} disabled={pagina + 1 >= paginas} onClick={() => setPagina((p) => p + 1)}>
                Próxima
              </button>
            </nav>
          ) : null}
        </>
      )}
      {empresa ? (
        <DialogoImportar
          titulo="Importar tabela de preços"
          descricao="Escolha o tipo, envie a planilha, confira como cada valor foi lido, corrija o que for preciso e confirme. Nenhum preço entra na tabela antes da confirmação."
        >
          <ImportarPrecos key={empresa.id} empresa={empresa.id} />
        </DialogoImportar>
      ) : null}
      {empresa ? (
        <PainelPreco empresa={empresa.id} precoId={aberto} aoFechar={() => setAberto(null)} aoRevisar={aoRevisar} />
      ) : null}
    </>
  );
}

/** Fonte em duas linhas fixas: o arquivo (ou fornecedor) e onde está o valor. */
function CelulaFonte({ principal, detalhe, titulo }: { principal: ReactNode; detalhe: string; titulo?: string }) {
  return (
    <span className="flex flex-col text-xs text-muted" title={titulo}>
      <span className="text-foreground">{principal}</span>
      <span className="whitespace-nowrap">{detalhe}</span>
    </span>
  );
}
