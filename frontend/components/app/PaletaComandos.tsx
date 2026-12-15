"use client";

import {
  BarChart3, Building2, PencilRuler, CornerDownLeft, FileSearch, FileText, FileUp, LoaderCircle, Monitor, Moon, Package, Plus, Search, Settings, Smartphone,
  Sun, Upload, type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { consultarAcervo } from "@/lib/api";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import { FORNECEDORES, INICIO, INTEGRACOES, OBRAS, ORCAMENTOS, PRECOS, REVISAO } from "@/lib/navegacao";
import { rotas } from "@/lib/rotas";
import { aplicarTema } from "@/lib/tema";

type Grupo = "Obras" | "Orçamentos" | "Fornecedores" | "Documentos" | "Ir para" | "Criar" | "Ajustes";
type Comando = {
  id: string;
  rotulo: string;
  /** Linha de apoio (cidade, código, trecho do documento). */
  detalhe?: string;
  grupo: Grupo;
  icone: LucideIcon;
  termos?: string;
  executar: (ir: (href: string) => void) => void;
};

/** Resposta de GET /busca/global: grupo nulo = o perfil não tem a permissão daquele tipo. */
type ResultadoGlobal = {
  obras: { id: number; nome: string; codigo: string | null; tipologia: string | null; cidade: string | null; uf: string | null }[] | null;
  orcamentos: { id: string; codigo: string; titulo: string; status: string; cliente: string | null }[] | null;
  fornecedores: { id: string; nome: string; cidade: string | null; uf: string | null }[] | null;
  documentos: { id: string; obra_id: number; obra_nome: string; documento_id: number; nome_arquivo: string; pagina: number | null; trecho: string }[] | null;
};

const MINIMO_BUSCA = 2;
const ESPERA_MS = 250;
const juntar = (...partes: (string | null | undefined)[]) => partes.filter(Boolean).join(" · ");

/** Resultados do acervo viram comandos que levam à ficha de cada registro. */
function comandosDoAcervo(r: ResultadoGlobal): Comando[] {
  return [
    ...(r.obras ?? []).map<Comando>((o) => ({
      id: `obra-${o.id}`, grupo: "Obras", icone: Building2, rotulo: o.nome,
      detalhe: juntar(o.codigo, o.tipologia, juntar(o.cidade, o.uf).replace(" · ", "/")),
      executar: (ir) => ir(`/obras?id=${o.id}`),
    })),
    ...(r.orcamentos ?? []).map<Comando>((o) => ({
      id: `orcamento-${o.id}`, grupo: "Orçamentos", icone: FileText, rotulo: o.titulo, detalhe: juntar(o.codigo, o.cliente, o.status),
      executar: (ir) => ir(rotas.historico(o.id)),
    })),
    ...(r.fornecedores ?? []).map<Comando>((f) => ({
      id: `fornecedor-${f.id}`, grupo: "Fornecedores", icone: Package, rotulo: f.nome, detalhe: juntar(f.cidade, f.uf).replace(" · ", "/"),
      executar: (ir) => ir(`/fornecedores?id=${encodeURIComponent(f.id)}`),
    })),
    ...(r.documentos ?? []).map<Comando>((d) => ({
      id: `documento-${d.id}`, grupo: "Documentos", icone: FileSearch,
      rotulo: `${d.nome_arquivo}${d.pagina ? `, p. ${d.pagina}` : ""}`,
      detalhe: `${d.obra_nome}: ${d.trecho.replace(/[«»]/g, "")}`,
      executar: (ir) => ir(`/obras?id=${d.obra_id}`),
    })),
  ];
}

const COMANDOS: Comando[] = [
  ...[INICIO, ORCAMENTOS, OBRAS, FORNECEDORES, PRECOS, REVISAO].map<Comando>((i) => ({
    id: i.href,
    rotulo: i.rotulo,
    grupo: "Ir para",
    icone: i.icone,
    executar: (ir) => ir(i.href),
  })),
  { id: "armazens", rotulo: "Armazéns graneleiros", grupo: "Ir para", icone: Building2, termos: "silo grãos", executar: (ir) => ir("/obras?aba=armazens") },
  { id: "qualidade", rotulo: "Qualidade do acervo", grupo: "Ir para", icone: BarChart3, termos: "painel indicadores início", executar: (ir) => ir("/dashboard?aba=qualidade") },
  { id: "comparar", rotulo: "Comparar obras", grupo: "Ir para", icone: Building2, termos: "comparação lado a lado", executar: (ir) => ir("/obras") },
  { id: "pranchas", rotulo: "Prancha editável", grupo: "Ir para", icone: PencilRuler, termos: "pdf projeto desenho medir quantitativo levantamento cad", executar: (ir) => ir("/pranchas") },
  { id: "instalar", rotulo: "Instalar o app", grupo: "Ir para", icone: Smartphone, termos: "celular aplicativo qr", executar: (ir) => ir("/instalar") },
  { id: "novo", rotulo: "Novo orçamento", grupo: "Criar", icone: Plus, termos: "planejar pedido cliente", executar: (ir) => ir("/projetar") },
  { id: "importar-precos", rotulo: "Importar tabela de preços", grupo: "Criar", icone: FileUp, termos: "planilha", executar: (ir) => ir("/precos?importar=1") },
  { id: "importar-fornecedores", rotulo: "Importar fornecedores", grupo: "Criar", icone: Upload, termos: "planilha", executar: (ir) => ir("/fornecedores?importar=1") },
  { id: "conta", rotulo: "Configurações da conta", grupo: "Ajustes", icone: Settings, termos: "senha perfil", executar: (ir) => ir("?config=conta") },
  { id: "empresa", rotulo: "Configurações da empresa", grupo: "Ajustes", icone: Building2, termos: "equipe membros", executar: (ir) => ir("?config=empresa") },
  { id: "integracoes", rotulo: INTEGRACOES.rotulo, grupo: "Ajustes", icone: INTEGRACOES.icone, termos: "google microsoft onedrive drive sinapi agenda email whatsapp", executar: (ir) => ir(INTEGRACOES.href) },
  { id: "tema-claro", rotulo: "Usar tema claro", grupo: "Ajustes", icone: Sun, executar: () => aplicarTema("claro") },
  { id: "tema-escuro", rotulo: "Usar tema escuro", grupo: "Ajustes", icone: Moon, executar: () => aplicarTema("escuro") },
  { id: "tema-sistema", rotulo: "Seguir o tema do sistema", grupo: "Ajustes", icone: Monitor, executar: () => aplicarTema("sistema") },
];

const normalizar = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Abre com Ctrl K / ⌘ K de qualquer tela logada, ou pelo evento "traco:abrir-paleta". */
export function abrirPaleta() {
  window.dispatchEvent(new Event("traco:abrir-paleta"));
}

/** Paleta de comandos (DESIGN.md seção 6): ir para páginas, criar, ajustes. Teclado: setas, Enter, Esc. */
export function PaletaComandos() {
  const router = useRouter();
  const dialogo = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const [busca, setBusca] = useState("");
  const [ativo, setAtivo] = useState(0);
  const [doAcervo, setDoAcervo] = useState<{ termo: string; comandos: Comando[]; erro: boolean } | null>(null);
  const idLista = useId();
  const empresaId = empresaAtiva(useSessao())?.id;
  const termo = busca.trim();
  const buscarNoAcervo = Boolean(empresaId) && termo.length >= MINIMO_BUSCA;

  useEffect(() => {
    if (!buscarNoAcervo || !empresaId) return;
    const abortar = new AbortController();
    const espera = window.setTimeout(() => {
      consultarAcervo<ResultadoGlobal>(empresaId, `/busca/global?q=${encodeURIComponent(termo)}&limite=5`, abortar.signal)
        .then((r) => setDoAcervo({ termo, comandos: comandosDoAcervo(r), erro: false }))
        .catch(() => {
          if (!abortar.signal.aborted) setDoAcervo({ termo, comandos: [], erro: true });
        });
    }, ESPERA_MS);
    return () => {
      window.clearTimeout(espera);
      abortar.abort();
    };
  }, [buscarNoAcervo, empresaId, termo]);

  const atual = buscarNoAcervo && doAcervo?.termo === termo ? doAcervo : null;
  const buscando = buscarNoAcervo && !atual;

  const abrir = useCallback(() => {
    const d = dialogo.current;
    if (!d || d.open) return;
    setBusca("");
    setAtivo(0);
    d.showModal();
    campo.current?.focus();
  }, []);

  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialogo.current?.open) dialogo.current.close();
        else abrir();
      }
    }
    window.addEventListener("keydown", aoTeclar);
    window.addEventListener("traco:abrir-paleta", abrir);
    return () => {
      window.removeEventListener("keydown", aoTeclar);
      window.removeEventListener("traco:abrir-paleta", abrir);
    };
  }, [abrir]);

  const filtrados = useMemo(() => {
    const q = normalizar(termo);
    if (!q) return COMANDOS;
    const comandos = COMANDOS.filter((c) => normalizar(`${c.rotulo} ${c.termos ?? ""} ${c.grupo}`).includes(q));
    // As telas que casam com o texto vêm antes: quem digita "obras" quer a tela, não uma obra chamada assim.
    return [...comandos, ...(atual?.comandos ?? [])];
  }, [termo, atual]);

  function executar(c: Comando) {
    dialogo.current?.close();
    c.executar((href) => router.push(href, { scroll: !href.startsWith("?") }));
  }

  function aoTeclarNoCampo(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAtivo((a) => (filtrados.length ? (a + 1) % filtrados.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAtivo((a) => (filtrados.length ? (a - 1 + filtrados.length) % filtrados.length : 0));
    } else if (e.key === "Enter" && filtrados[ativo]) {
      e.preventDefault();
      executar(filtrados[ativo]);
    }
  }

  let grupoAnterior = "";

  return (
    <dialog
      ref={dialogo}
      aria-label="Buscar ou ir para"
      aria-busy={buscando || undefined}
      className="dialog-animado app-shell m-auto mt-[12vh] w-[min(36rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl backdrop:bg-noite/60"
      onClick={(e) => {
        if (e.target === dialogo.current) dialogo.current?.close();
      }}
    >
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search aria-hidden="true" className="size-5 shrink-0 text-muted" strokeWidth={1.75} />
        <input
          ref={campo}
          role="combobox"
          aria-expanded="true"
          aria-controls={idLista}
          aria-activedescendant={filtrados[ativo] ? `${idLista}-${filtrados[ativo].id}` : undefined}
          aria-label="Buscar obra, orçamento, fornecedor, documento ou página"
          placeholder="Buscar obra, orçamento, fornecedor ou tela…"
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setAtivo(0);
          }}
          onKeyDown={aoTeclarNoCampo}
          className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
        />
        {buscando ? <LoaderCircle aria-label="Buscando no acervo" className="size-4 shrink-0 text-muted motion-safe:animate-spin" /> : null}
        <kbd className="rounded border border-border px-1.5 text-xs text-muted max-[759px]:hidden">Esc</kbd>
      </div>
      <ul id={idLista} role="listbox" aria-label="Comandos" className="max-h-[min(24rem,60vh)] overflow-y-auto p-2">
        {filtrados.length === 0 ? (
          <li className="px-3 py-8 text-center text-muted">
            {buscando ? "Buscando no acervo…" : `Nada encontrado para “${busca}”.`}
          </li>
        ) : (
          filtrados.map((c, i) => {
            const cabecalho = c.grupo !== grupoAnterior ? c.grupo : null;
            grupoAnterior = c.grupo;
            const selecionado = i === ativo;
            return (
              <li key={c.id} role="presentation">
                {cabecalho ? (
                  <p role="presentation" className="px-3 pt-3 pb-1 text-xs font-semibold text-muted">
                    {cabecalho}
                  </p>
                ) : null}
                <div
                  id={`${idLista}-${c.id}`}
                  role="option"
                  aria-selected={selecionado}
                  onMouseMove={() => setAtivo(i)}
                  onClick={() => executar(c)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 ${selecionado ? "bg-primary-soft text-foreground" : "text-foreground"}`}
                >
                  <c.icone aria-hidden="true" className={`size-5 shrink-0 ${selecionado ? "text-primary" : "text-muted"}`} strokeWidth={1.75} />
                  <span className="flex min-w-0 flex-1 flex-col py-1.5">
                    <span className="truncate">{c.rotulo}</span>
                    {c.detalhe ? <span className="truncate text-xs text-muted">{c.detalhe}</span> : null}
                  </span>
                  {selecionado ? <CornerDownLeft aria-hidden="true" className="size-4 text-muted" /> : null}
                </div>
              </li>
            );
          })
        )}
      </ul>
      {atual?.erro ? (
        <p role="status" className="border-t border-border px-4 py-2 text-xs text-muted">A busca no acervo não respondeu; as telas continuam disponíveis.</p>
      ) : !empresaId ? null : (
        <p className="border-t border-border px-4 py-2 text-xs text-muted max-[759px]:hidden">
          Digite 2 letras para buscar obras, orçamentos, fornecedores e documentos. Ctrl K abre de qualquer tela.
        </p>
      )}
    </dialog>
  );
}
