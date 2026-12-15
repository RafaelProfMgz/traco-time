"use client";

import { AjudaFlutuante } from "@/components/app/AjudaFlutuante";
import { Ellipsis, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { PaletaComandos, abrirPaleta } from "@/components/app/PaletaComandos";
import { ConfiguracoesDialog } from "@/components/ConfiguracoesDialog";
import { BarrasDoLogo } from "@/components/guia/BarrasDoLogo";
import { TelaCarregando } from "@/components/guia/TelaCarregando";
import { useAcessoAdmin } from "@/lib/admin";
import { consultarAcervo } from "@/lib/api";
import { empresaAtiva, useSessao } from "@/lib/armazenamento";
import {
  ADMIN,
  FORNECEDORES,
  INICIO,
  INTEGRACOES,
  OBRAS,
  ORCAMENTOS,
  PLANEJAR,
  PRANCHAS,
  PRECOS,
  REVISAO,
  type ItemNavegacao,
} from "@/lib/navegacao";
import type { Painel } from "@/lib/painel";

function paginaAtiva(caminho: string, href: string) {
  return caminho === href || caminho.startsWith(`${href}/`);
}

const NOVO: ItemNavegacao = { ...PLANEJAR, rotulo: "Novo orçamento", curto: "Novo", icone: Plus };
const TRABALHO: ItemNavegacao[] = [INICIO, ORCAMENTOS, PRANCHAS];
const ACERVO: ItemNavegacao[] = [OBRAS, FORNECEDORES, PRECOS, REVISAO];

/** Trilho recolhido (preferência salva no navegador). */
const CHAVE_TRILHO = "traco:trilho-recolhido";
const ouvintesTrilho = new Set<() => void>();
function lerTrilho() {
  try {
    return localStorage.getItem(CHAVE_TRILHO) === "1";
  } catch {
    return false;
  }
}
function gravarTrilho(recolhido: boolean) {
  try {
    localStorage.setItem(CHAVE_TRILHO, recolhido ? "1" : "0");
  } catch {
    /* sem armazenamento: vale só nesta visita */
  }
  ouvintesTrilho.forEach((f) => f());
}
function useTrilhoRecolhido() {
  return useSyncExternalStore(
    (f) => {
      ouvintesTrilho.add(f);
      return () => ouvintesTrilho.delete(f);
    },
    lerTrilho,
    () => false,
  );
}
const ABAS: ItemNavegacao[] = [INICIO, NOVO, ORCAMENTOS, REVISAO];
const MAIS: ItemNavegacao[] = [OBRAS, FORNECEDORES, PRECOS, PRANCHAS, INTEGRACOES];

/** Quantas linhas esperam revisão. Falha em silêncio: o contador só some. */
function usePendentesDeRevisao(naRevisao: boolean) {
  const empresa = empresaAtiva(useSessao());
  const empresaId = empresa?.id ?? null;
  const [pendentes, setPendentes] = useState(0);

  useEffect(() => {
    if (!empresaId) return;
    const abortar = new AbortController();
    consultarAcervo<Painel>(empresaId, "/painel", abortar.signal)
      .then((d) => {
        if (!abortar.signal.aborted) setPendentes(d.revisao.pendentes);
      })
      .catch(() => {
        if (!abortar.signal.aborted) setPendentes(0);
      });
    return () => abortar.abort();
  }, [empresaId, naRevisao]);

  return pendentes;
}

/**
 * Moldura das telas logadas. Trilho lateral de 92 px a partir de 760 px; abaixo disso, menu de baixo
 * com "Mais". Sem sessão, volta ao login.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const sessao = useSessao();
  const router = useRouter();

  useEffect(() => {
    if (sessao === null) router.replace("/login");
  }, [sessao, router]);

  if (!sessao) return <TelaCarregando />;

  const empresa = empresaAtiva(sessao);

  return (
    <div className="app-shell flex flex-1 flex-col">
      <RaizDoShell>
        <a
          href="#conteudo"
          className="sr-only rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        >
          Pular para o conteúdo
        </a>

        <Suspense fallback={<Menus caminho="" />}>
          <MenusAtuais />
        </Suspense>

        <main
          id="conteudo"
          tabIndex={-1}
          key={`${sessao.email}:${empresa?.id ?? ""}`}
          className="min-w-0 flex-1 bg-background outline-none xl:pr-[var(--painel-reservado,0px)]"
        >
          <TopoCelular />
          <div className="area-conteudo">{children}</div>
        </main>

        <ConfiguracoesDialog />
        <PaletaComandos />
        <AjudaFlutuante />
      </RaizDoShell>
    </div>
  );
}

function RaizDoShell({ children }: { children: ReactNode }) {
  const recolhido = useTrilhoRecolhido();
  return (
    <div className="shell-raiz" data-recolhido={recolhido ? "" : undefined}>
      {children}
    </div>
  );
}

function MenusAtuais() {
  return <Menus caminho={usePathname()} />;
}

function Contador({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <>
      <span className="item-menu-contador" aria-hidden="true">
        {n > 99 ? "99+" : n}
      </span>
      <span className="sr-only">, {n} pendentes</span>
    </>
  );
}

function ItemLink({ item, caminho, pendentes = 0, aoClicar, curto = false, className = "" }: { item: ItemNavegacao; caminho: string; pendentes?: number; aoClicar?: () => void; curto?: boolean; className?: string }) {
  const ativo = paginaAtiva(caminho, item.href);
  return (
    <Link
      href={item.href}
      onClick={aoClicar}
      aria-current={ativo ? "page" : undefined}
      className={`item-menu ${className}`}
    >
      <item.icone aria-hidden="true" strokeWidth={ativo ? 2.25 : 1.75} />
      {curto ? (
        <span>
          {item.curto}
          {item.rotulo.startsWith(item.curto) ? <span className="sr-only">{item.rotulo.slice(item.curto.length)}</span> : null}
        </span>
      ) : (
        <span className="rotulo">{item.rotulo}</span>
      )}
      <Contador n={pendentes} />
    </Link>
  );
}

function Menus({ caminho }: { caminho: string }) {
  const pendentes = usePendentesDeRevisao(paginaAtiva(caminho, REVISAO.href));
  const admin = useAcessoAdmin(useSessao()?.email);
  const [maisAberto, setMaisAberto] = useState(false);
  const botaoMais = useRef<HTMLButtonElement>(null);
  const painelMais = useRef<HTMLDivElement>(null);
  const emMais = [...MAIS, ADMIN].some((i) => paginaAtiva(caminho, i.href));

  useEffect(() => {
    if (!maisAberto) return;
    painelMais.current?.querySelector<HTMLElement>("a")?.focus();
    function aoTeclar(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setMaisAberto(false);
      botaoMais.current?.focus();
    }
    function aoClicarFora(e: MouseEvent) {
      const alvo = e.target as Node;
      if (painelMais.current?.contains(alvo) || botaoMais.current?.contains(alvo)) return;
      setMaisAberto(false);
    }
    function aoSairDoFoco(e: FocusEvent) {
      const destino = e.relatedTarget as Node | null;
      if (!destino) return;
      if (painelMais.current?.contains(destino) || botaoMais.current?.contains(destino)) return;
      setMaisAberto(false);
    }
    const painel = painelMais.current;
    const botao = botaoMais.current;
    document.addEventListener("keydown", aoTeclar);
    document.addEventListener("mousedown", aoClicarFora);
    painel?.addEventListener("focusout", aoSairDoFoco);
    botao?.addEventListener("focusout", aoSairDoFoco);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      document.removeEventListener("mousedown", aoClicarFora);
      painel?.removeEventListener("focusout", aoSairDoFoco);
      botao?.removeEventListener("focusout", aoSairDoFoco);
    };
  }, [maisAberto]);

  return (
    <>
      <Trilho caminho={caminho} pendentes={pendentes} admin={admin} />

      <nav aria-label="Menu principal (celular)" className="menu-baixo no-print">
        {ABAS.map((item) => (
          <ItemLink
            key={item.href}
            item={item}
            caminho={caminho}
            curto
            className={item === NOVO ? "menu-novo" : ""}
            pendentes={item === REVISAO ? pendentes : 0}
            aoClicar={() => setMaisAberto(false)}
          />
        ))}
        <button
          ref={botaoMais}
          type="button"
          className="item-menu"
          aria-expanded={maisAberto}
          aria-controls="mais-painel"
          aria-current={emMais ? "true" : undefined}
          onClick={() => setMaisAberto((v) => !v)}
        >
          <Ellipsis aria-hidden="true" strokeWidth={emMais ? 2.25 : 1.75} />
          <span>Mais</span>
        </button>
      </nav>

      <div ref={painelMais} id="mais-painel" className="mais-painel no-print" hidden={!maisAberto}>
        {MAIS.map((item) => (
          <ItemLink key={item.href} item={item} caminho={caminho} aoClicar={() => setMaisAberto(false)} />
        ))}
        {admin ? <ItemLink item={ADMIN} caminho={caminho} aoClicar={() => setMaisAberto(false)} /> : null}
        <Link
          href="?config=conta"
          scroll={false}
          aria-haspopup="dialog"
          className="item-menu"
          onClick={() => setMaisAberto(false)}
        >
          <Settings aria-hidden="true" strokeWidth={1.75} />
          <span>Configurações</span>
        </Link>
      </div>
    </>
  );
}

function Trilho({ caminho, pendentes, admin }: { caminho: string; pendentes: number; admin: boolean }) {
  const sessao = useSessao();
  const empresa = empresaAtiva(sessao);
  const recolhido = useTrilhoRecolhido();
  const novoAtivo = paginaAtiva(caminho, NOVO.href);
  const inicial = (sessao?.nome || sessao?.email || "?").trim().charAt(0).toUpperCase();

  return (
    <nav aria-label="Menu principal" className="trilho no-print">
      <div className="trilho-topo">
        <Link href={INICIO.href} aria-label="TRAÇO, ir para o início" className="trilho-logo">
          <BarrasDoLogo />
          <span className="rotulo" aria-hidden="true">
            TRAÇO
          </span>
        </Link>
        <button
          type="button"
          className="trilho-recolher"
          onClick={() => gravarTrilho(!recolhido)}
          aria-label={recolhido ? "Expandir menu" : "Recolher menu"}
          title={recolhido ? "Expandir menu" : "Recolher menu"}
        >
          {recolhido ? <PanelLeftOpen aria-hidden="true" strokeWidth={1.75} /> : <PanelLeftClose aria-hidden="true" strokeWidth={1.75} />}
        </button>
      </div>

      <button type="button" className="trilho-busca" onClick={abrirPaleta} aria-keyshortcuts="Control+K Meta+K">
        <Search aria-hidden="true" strokeWidth={1.75} />
        <span className="rotulo">Buscar ou ir para</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>

      <Link href={NOVO.href} className="trilho-novo" aria-current={novoAtivo ? "page" : undefined}>
        <Plus aria-hidden="true" strokeWidth={2.25} />
        <span className="rotulo">Novo orçamento</span>
      </Link>

      <p className="trilho-grupo" aria-hidden="true">
        Trabalho
      </p>
      {TRABALHO.map((item) => (
        <ItemLink key={item.href} item={item} caminho={caminho} />
      ))}
      <p className="trilho-grupo" aria-hidden="true">
        Acervo
      </p>
      {ACERVO.map((item) => (
        <ItemLink key={item.href} item={item} caminho={caminho} pendentes={item === REVISAO ? pendentes : 0} />
      ))}

      <div className="trilho-fim">
        {admin ? <ItemLink item={ADMIN} caminho={caminho} /> : null}
        <ItemLink item={INTEGRACOES} caminho={caminho} />
        <Link href="?config=empresa" scroll={false} aria-haspopup="dialog" className="item-menu">
          <Settings aria-hidden="true" strokeWidth={1.75} />
          <span className="rotulo">Configurações</span>
        </Link>
        <Link href="?config=conta" scroll={false} aria-haspopup="dialog" className="trilho-usuario" aria-label={`Minha conta: ${sessao?.nome || sessao?.email || ""}`}>
          <span className="trilho-avatar" aria-hidden="true">
            {inicial}
          </span>
          <span className="trilho-usuario-texto" aria-hidden="true">
            <span>{sessao?.nome || sessao?.email}</span>
            <span>{empresa?.nome ?? "Sem empresa"}</span>
          </span>
        </Link>
      </div>
    </nav>
  );
}

/** Barra superior do celular: marca e busca. */
function TopoCelular() {
  return (
    <div className="topo-celular no-print">
      <Link href={INICIO.href} aria-label="TRAÇO, ir para o início" className="trilho-logo">
        <BarrasDoLogo />
        <span aria-hidden="true">TRAÇO</span>
      </Link>
      <button type="button" onClick={abrirPaleta} aria-label="Buscar ou ir para">
        <Search aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </button>
    </div>
  );
}
