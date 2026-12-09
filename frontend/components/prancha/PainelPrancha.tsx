"use client";

import { Check, Clock, Eye, EyeOff, Layers, ListChecks, MousePointer2, Sparkles, Trash } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { botao, campo, NaoIdentificado } from "@/components/ui";
import {
  buscarElementos, formatarQuantidade, PARAMETROS, SEM_ELEMENTO, type TipoMedicao,
} from "@/lib/prancha/biblioteca";
import { interpretar, resumoDaSelecao, type Comando, type Previa } from "@/lib/prancha/comandos";
import { quantidades, semelhantes, type Acao, type Documento, type Medicao } from "@/lib/prancha/documento";
import { apagarVersao, chaveDa, listarVersoes, lerVersao, type ResumoVersao } from "@/lib/prancha/versoes";

type Aba = "medicoes" | "selecao" | "camadas" | "assistente" | "versoes";

const ABAS: { id: Aba; nome: string; icone: typeof Layers }[] = [
  { id: "medicoes", nome: "Medições", icone: ListChecks },
  { id: "selecao", nome: "Seleção", icone: MousePointer2 },
  { id: "camadas", nome: "Camadas", icone: Layers },
  { id: "assistente", nome: "Assistente", icone: Sparkles },
  { id: "versoes", nome: "Versões", icone: Clock },
];

type Props = {
  doc: Documento;
  selecao: number[];
  ocultas: Set<number>;
  mostrarVetores: boolean;
  aoMostrarVetores: (v: boolean) => void;
  aoOcultas: (s: Set<number>) => void;
  aoSelecionar: (ids: number[]) => void;
  aoAcao: (a: Acao) => void;
  aoDestacar: (id: string | null) => void;
  aoRestaurar: (doc: Documento) => void;
  aviso: string | null;
};

const hex = (cor: number) => `#${cor.toString(16).padStart(6, "0")}`;
const NOMES_TIPO: Record<TipoMedicao, string> = { comprimento: "Comprimento", area: "Área", contagem: "Contagem" };

export function PainelPrancha(props: Props) {
  const [aba, setAba] = useState<Aba>("medicoes");
  // Seleção nova leva à aba Seleção (só quando vem do canvas, não ao apagar).
  const temSelecao = props.selecao.length > 0;
  const [tinhaSelecao, setTinhaSelecao] = useState(temSelecao);
  if (temSelecao !== tinhaSelecao) {
    setTinhaSelecao(temSelecao);
    if (temSelecao && (aba === "medicoes" || aba === "camadas")) setAba("selecao");
  }

  return (
    <aside aria-label="Painel da prancha" className="flex min-h-0 flex-col rounded-xl border border-border bg-surface max-lg:max-h-[45dvh] lg:w-80 xl:w-96">
      <div role="tablist" aria-label="Seções do painel" className="grid shrink-0 grid-cols-5 border-b border-border">
        {ABAS.map((a) => (
          <button
            key={a.id}
            role="tab"
            type="button"
            aria-selected={aba === a.id}
            onClick={() => setAba(a.id)}
            className={`flex min-w-0 flex-col items-center gap-0.5 border-b-2 px-1 py-1.5 text-xs ${aba === a.id ? "border-primary font-semibold text-primary" : "border-transparent text-muted hover:text-foreground"}`}
          >
            <a.icone aria-hidden="true" className="size-4" />
            <span className="max-w-full truncate">
              {a.nome}
              {a.id === "medicoes" && props.doc.medicoes.length ? ` (${props.doc.medicoes.length})` : ""}
              {a.id === "selecao" && temSelecao ? ` (${props.selecao.length})` : ""}
            </span>
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
        {props.aviso ? <p role="status" className="mb-3 rounded-md bg-surface-muted px-2 py-1.5 text-xs">{props.aviso}</p> : null}
        {aba === "medicoes" ? <Medicoes {...props} /> : null}
        {aba === "selecao" ? <Selecao {...props} /> : null}
        {aba === "camadas" ? <Camadas {...props} /> : null}
        {aba === "assistente" ? <Assistente {...props} /> : null}
        {aba === "versoes" ? <Versoes {...props} /> : null}
      </div>
    </aside>
  );
}

function Vazio({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-muted">{children}</p>;
}

function Medicoes({ doc, aoAcao, aoDestacar }: Props) {
  if (doc.medicoes.length === 0) {
    return <Vazio>Nenhuma medição ainda. Calibre a escala (K) e use Medir comprimento (M), área (A) ou Contar (C).</Vazio>;
  }
  return (
    <ul className="grid gap-3">
      {doc.medicoes.map((m, i) => (
        <li key={m.id} onMouseEnter={() => aoDestacar(m.id)} onMouseLeave={() => aoDestacar(null)}>
          <CartaoMedicao m={m} n={i + 1} doc={doc} aoAcao={aoAcao} />
        </li>
      ))}
    </ul>
  );
}

function CartaoMedicao({ m, n, doc, aoAcao }: { m: Medicao; n: number; doc: Documento; aoAcao: (a: Acao) => void }) {
  const { base, elemento, derivados } = quantidades(m, doc.escala);
  const parametros = [...new Set(elemento?.derivados.flatMap((d) => d.parametros) ?? [])];
  return (
    <article className="grid min-w-0 gap-2 rounded-lg border border-border p-2.5" aria-label={`Medição ${n}`}>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: hex(elemento?.cor ?? 0x52525b) }} />
        <span className="font-semibold">{NOMES_TIPO[m.tipo]} {n}</span>
        <span className={`ml-auto rounded-full px-2 text-xs ${m.status === "revisada" ? "bg-surface-muted text-success" : "bg-warning-bg text-warning"}`}>
          {m.status === "revisada" ? "revisada" : "pendente"}
        </span>
      </div>
      <label className="grid gap-1 text-xs text-muted">
        Elemento
        <select
          className={`${campo} h-9 w-full min-w-0 text-sm text-foreground`}
          value={m.elemento}
          onChange={(e) => aoAcao({ tipo: "atualizar-medicao", id: m.id, mudancas: { elemento: e.target.value, status: "pendente" } })}
        >
          <option value={SEM_ELEMENTO}>Medição livre</option>
          {buscarElementos("", m.tipo).map((el) => <option key={el.id} value={el.id}>{el.categoria}: {el.nome}</option>)}
        </select>
      </label>
      <p className="text-base font-semibold tabular-nums">
        {base.valor === null ? <NaoIdentificado /> : formatarQuantidade(base.valor, base.unidade)}
        {base.valor === null ? <span className="ml-2 text-xs font-normal text-muted">calibre a escala</span> : null}
      </p>
      {parametros.length ? (
        <div className="grid grid-cols-2 gap-2">
          {parametros.map((id) => (
            <label key={id} className="grid gap-0.5 text-xs text-muted" title={PARAMETROS[id].ajuda}>
              {PARAMETROS[id].nome} ({PARAMETROS[id].unidade})
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                className={`${campo} h-8 w-full min-w-0 text-sm text-foreground`}
                value={m.parametros[id] ?? ""}
                placeholder="informar"
                onChange={(e) => {
                  const valor = e.target.value === "" ? undefined : Number(e.target.value);
                  const proximos = { ...m.parametros };
                  if (valor === undefined || !Number.isFinite(valor)) delete proximos[id];
                  else proximos[id] = valor;
                  aoAcao({ tipo: "atualizar-medicao", id: m.id, mudancas: { parametros: proximos, status: "pendente" } });
                }}
              />
            </label>
          ))}
        </div>
      ) : null}
      {derivados.length ? (
        <dl className="grid gap-1">
          {derivados.map((d) => (
            <div key={d.derivado.id} className="flex items-baseline justify-between gap-2">
              <dt className="text-xs text-muted">
                {d.derivado.nome}
                <span className="block">{d.derivado.formula}</span>
              </dt>
              <dd className="text-right tabular-nums">
                {d.valor === null ? (
                  <span className="grid justify-items-end gap-0.5">
                    <NaoIdentificado />
                    <span className="text-xs text-muted">falta {d.faltando.map((f) => f.nome.toLowerCase()).join(", ")}</span>
                  </span>
                ) : (
                  formatarQuantidade(d.valor, d.derivado.unidade)
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="text-xs text-muted">
        Origem: {doc.arquivo.nome}, p. {doc.pagina}
        {doc.escala ? `, escala por cota de ${doc.escala.referencia.metros.toLocaleString("pt-BR")} m` : ", sem escala"}
        {m.autoria === "ia" ? ", sugerida pelo assistente" : ""}.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={botao.fantasma}
          disabled={base.valor === null}
          onClick={() => aoAcao({ tipo: "atualizar-medicao", id: m.id, mudancas: { status: m.status === "revisada" ? "pendente" : "revisada" } })}
        >
          <Check aria-hidden="true" className="size-4" />
          {m.status === "revisada" ? "Voltar a pendente" : "Marcar revisada"}
        </button>
        <button type="button" className={`${botao.fantasma} ml-auto text-danger`} onClick={() => aoAcao({ tipo: "remover-medicao", id: m.id })}>
          <Trash aria-hidden="true" className="size-4" />
          Remover
        </button>
      </div>
    </article>
  );
}

function Selecao({ doc, selecao, aoSelecionar, aoAcao }: Props) {
  const resumo = useMemo(() => resumoDaSelecao(doc, selecao), [doc, selecao]);
  const [elemento, setElemento] = useState("");
  if (selecao.length === 0) return <Vazio>Nada selecionado. Use Selecionar (V) e clique num traço ou arraste uma janela.</Vazio>;
  const m = doc.escala?.metrosPorUnidade;
  const primeiro = doc.objetos[selecao[0]];
  return (
    <div className="grid gap-3">
      <dl className="grid grid-cols-2 gap-2">
        <div><dt className="text-xs text-muted">Traços</dt><dd className="font-semibold tabular-nums">{resumo.tracos.toLocaleString("pt-BR")}</dd></div>
        <div><dt className="text-xs text-muted">Textos</dt><dd className="font-semibold tabular-nums">{resumo.textos.toLocaleString("pt-BR")}</dd></div>
        <div>
          <dt className="text-xs text-muted">Comprimento somado</dt>
          <dd className="tabular-nums">{m ? formatarQuantidade(resumo.comprimento * m, "m") : <NaoIdentificado />}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Área dos contornos fechados</dt>
          <dd className="tabular-nums">{m ? formatarQuantidade(resumo.area * m * m, "m²") : <NaoIdentificado />}</dd>
        </div>
      </dl>
      {primeiro?.tipo === "texto" && selecao.length === 1 ? <p>Texto: “{primeiro.texto}” (duplo clique para editar)</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={botao.pequeno} disabled={selecao.length !== 1} onClick={() => aoSelecionar(semelhantes(doc, selecao[0]))}>
          Selecionar semelhantes
        </button>
        <button type="button" className={`${botao.pequeno} text-danger`} onClick={() => aoAcao({ tipo: "apagar", ids: selecao })}>
          <Trash aria-hidden="true" className="size-4" />
          Apagar
        </button>
      </div>
      <form
        className="grid gap-2 rounded-lg border border-border p-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          const previa = interpretar(doc, { acao: "medir_selecao", elemento: elemento || undefined }, selecao);
          for (const a of previa.acoes) aoAcao(a);
        }}
      >
        <label className="grid gap-1 text-xs text-muted">
          Medir a seleção como
          <select className={`${campo} h-9 w-full min-w-0 text-sm text-foreground`} value={elemento} onChange={(e) => setElemento(e.target.value)}>
            <option value="">Medição livre</option>
            {buscarElementos("").filter((el) => el.medicao !== "contagem").map((el) => (
              <option key={el.id} value={el.id}>{el.nome} ({el.medicao === "area" ? "área" : "comprimento"})</option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted">Contornos fechados viram área; linhas abertas, comprimento. Tudo entra como pendente.</p>
        <button type="submit" className={botao.secundario}>Medir seleção</button>
      </form>
    </div>
  );
}

function Camadas({ doc, ocultas, aoOcultas, aoSelecionar, mostrarVetores, aoMostrarVetores }: Props) {
  const cores = useMemo(() => {
    const contagem = new Map<number, number>();
    for (const o of doc.objetos) if (!o.apagado) contagem.set(o.estilo.cor, (contagem.get(o.estilo.cor) ?? 0) + 1);
    return [...contagem].sort((a, b) => b[1] - a[1]);
  }, [doc.objetos]);
  return (
    <div className="grid gap-3">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={mostrarVetores} onChange={(e) => aoMostrarVetores(e.target.checked)} />
        Mostrar os objetos editáveis
      </label>
      <p className="text-xs text-muted">
        O PDF não traz o nome das camadas do CAD nesta versão; os objetos são agrupados pela cor do traço.
      </p>
      <ul className="grid gap-1">
        {cores.map(([cor, n]) => {
          const oculta = ocultas.has(cor);
          return (
            <li key={cor} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-surface-muted">
              <span aria-hidden="true" className="size-4 rounded border border-border" style={{ background: hex(cor) }} />
              <span className="font-mono text-xs">{hex(cor)}</span>
              <span className="text-xs text-muted tabular-nums">{n.toLocaleString("pt-BR")}</span>
              <button
                type="button"
                className={`${botao.fantasma} ml-auto`}
                onClick={() => aoSelecionar(doc.objetos.filter((o) => !o.apagado && o.estilo.cor === cor).map((o) => o.id))}
                disabled={oculta}
              >
                Selecionar
              </button>
              <button
                type="button"
                aria-pressed={!oculta}
                aria-label={`${oculta ? "Mostrar" : "Esconder"} a cor ${hex(cor)}`}
                className={botao.fantasma}
                onClick={() => {
                  const s = new Set(ocultas);
                  if (oculta) s.delete(cor);
                  else s.add(cor);
                  aoOcultas(s);
                }}
              >
                {oculta ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Assistente por comandos: as mesmas operações que a IA vai pedir (ver lib/prancha/comandos.ts).
 * Cada comando mostra uma prévia e só muda a prancha depois de confirmar.
 */
function Assistente({ doc, selecao, aoAcao, aoSelecionar }: Props) {
  const [padrao, setPadrao] = useState("P#");
  const [elementoContagem, setElementoContagem] = useState("pilar");
  const [previa, setPrevia] = useState<Previa | null>(null);

  function pedir(c: Comando) {
    const p = interpretar(doc, c, selecao);
    setPrevia(p);
    if (p.selecao && p.acoes.length === 0 && !p.erro) aoSelecionar(p.selecao);
  }

  return (
    <div className="grid gap-4">
      <p className="text-xs text-muted">
        Estes comandos são os mesmos que a IA vai usar. Ela escolhe o comando; as contas são da biblioteca de construção e
        tudo passa pela sua confirmação.
      </p>
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); pedir({ acao: "contar_textos", padrao, elemento: elementoContagem }); }}>
        <p className="font-semibold">Contar pelos rótulos</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs text-muted">
            Padrão (# = número, * = qualquer)
            <input className={`${campo} h-9 w-full min-w-0 text-sm text-foreground`} value={padrao} onChange={(e) => setPadrao(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Elemento
            <select className={`${campo} h-9 w-full min-w-0 text-sm text-foreground`} value={elementoContagem} onChange={(e) => setElementoContagem(e.target.value)}>
              {buscarElementos("", "contagem").map((el) => <option key={el.id} value={el.id}>{el.nome}</option>)}
            </select>
          </label>
        </div>
        <button type="submit" className={botao.secundario}>Ver prévia</button>
      </form>
      <div className="grid gap-2">
        <p className="font-semibold">Selecionar</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={botao.pequeno} disabled={selecao.length !== 1} onClick={() => pedir({ acao: "selecionar", por: "semelhantes", valor: selecao[0] })}>
            Semelhantes ao selecionado
          </button>
          <button type="button" className={botao.pequeno} onClick={() => pedir({ acao: "selecionar", por: "texto", valor: padrao })}>
            Textos “{padrao}”
          </button>
        </div>
      </div>
      {previa ? (
        <div role="status" className={`grid gap-2 rounded-lg border p-2.5 ${previa.erro ? "border-danger" : "border-primary"}`}>
          <p className="font-semibold">{previa.erro ? "Não deu" : "Prévia"}</p>
          <p>{previa.erro ?? previa.resumo}</p>
          {previa.acoes.length ? (
            <div className="flex gap-2">
              <button type="button" className={botao.primario} onClick={() => { for (const a of previa.acoes) aoAcao(a); setPrevia(null); }}>
                Confirmar
              </button>
              <button type="button" className={botao.secundario} onClick={() => setPrevia(null)}>Descartar</button>
            </div>
          ) : null}
        </div>
      ) : null}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">Biblioteca de construção ({buscarElementos("").length} elementos)</summary>
        <ul className="mt-2 grid gap-1">
          {buscarElementos("").map((el) => (
            <li key={el.id}>
              <strong className="text-foreground">{el.nome}</strong> · {NOMES_TIPO[el.medicao].toLowerCase()}
              {el.derivados.length ? ` → ${el.derivados.map((d) => `${d.nome.toLowerCase()} (${d.formula})`).join("; ")}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Versoes({ doc, aoRestaurar }: Props) {
  const [lista, setLista] = useState<ResumoVersao[] | null>(null);
  const [erro, setErro] = useState(false);
  const chave = chaveDa(doc);
  useEffect(() => {
    let vivo = true;
    listarVersoes(chave).then((l) => vivo && setLista(l)).catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
  }, [chave]);
  if (erro) return <Vazio>Este navegador não deixou ler as versões salvas.</Vazio>;
  if (!lista) return <Vazio>Carregando…</Vazio>;
  if (lista.length === 0) return <Vazio>Nenhuma versão salva desta página. Use “Salvar versão” no topo.</Vazio>;
  return (
    <ul className="grid gap-2">
      {lista.map((v) => (
        <li key={v.id} className="grid gap-1 rounded-lg border border-border p-2.5">
          <span className="font-semibold">{new Date(v.salvaEm).toLocaleString("pt-BR")}</span>
          <span className="text-xs text-muted">{v.objetos.toLocaleString("pt-BR")} objetos · {v.medicoes} medições</span>
          <div className="flex gap-2">
            <button type="button" className={botao.fantasma} onClick={async () => {
              const completa = await lerVersao(v.id);
              if (completa) aoRestaurar(completa.doc);
            }}>
              Abrir
            </button>
            <button type="button" className={`${botao.fantasma} ml-auto text-danger`} onClick={async () => {
              await apagarVersao(v.id);
              setLista((l) => l?.filter((x) => x.id !== v.id) ?? null);
            }}>
              Apagar
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
