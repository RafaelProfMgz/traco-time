"use client";

import type { Application, BitmapText, Container, Graphics, Sprite } from "pixi.js";
import { useEffect, useRef, useState } from "react";
import { elementoPorId } from "@/lib/prancha/biblioteca";
import type { Acao, Documento, Medicao, ObjetoPrancha } from "@/lib/prancha/documento";
import { cota, linha, nuvem, retangulo, seta } from "@/lib/prancha/formas";
import { caixaEntre, distancia, travarAngulo, type Ponto } from "@/lib/prancha/geometria";
import { IndiceEspacial, indexar } from "@/lib/prancha/indice";

/**
 * Canvas WebGL (PixiJS) da prancha. Os objetos ficam em blocos de BLOCO itens: uma edição só redesenha os blocos
 * que mudaram, então mover uma linha numa prancha de 500 mil traços não refaz a página inteira.
 */

export type Ferramenta =
  | "selecionar" | "mao" | "linha" | "retangulo" | "nuvem" | "cota" | "seta" | "texto"
  | "calibrar" | "comprimento" | "area" | "contagem";

export const FERRAMENTAS_DE_DOIS_PONTOS: Ferramenta[] = ["linha", "retangulo", "nuvem", "cota", "seta", "calibrar"];

type Props = {
  doc: Documento;
  fundo: HTMLCanvasElement | null;
  mostrarFundo: boolean;
  mostrarVetores: boolean;
  /** Cores (camadas) escondidas. */
  ocultas: Set<number>;
  ferramenta: Ferramenta;
  selecao: number[];
  medicaoDestacada: string | null;
  aoSelecionar: (ids: number[]) => void;
  aoAcao: (acao: Acao) => void;
  aoCalibrar: (a: Ponto, b: Ponto) => void;
  aoTexto: (p: Ponto) => void;
  aoEditarTexto: (id: number) => void;
  aoMedir: (tipo: Medicao["tipo"], pontos: number[]) => void;
  /** Coordenada do cursor na prancha, para a barra de status. */
  aoCursor?: (p: Ponto | null) => void;
};

const BLOCO = 4000;
const COR_SELECAO = 0x2563eb;
const COR_RASCUNHO = 0xd6336c;
const TAMANHO_FONTE = 32;
const TOLERANCIA_PX = 6;
const ENCAIXE_PX = 10;

type Cena = {
  app: Application;
  mundo: Container;
  fundo: Sprite | null;
  vetores: Container;
  textos: Container;
  selecao: Graphics;
  movendo: Graphics;
  medicoes: Graphics;
  rascunho: Graphics;
  blocos: Graphics[];
  blocosTexto: Container[];
  textosPorId: Map<number, BitmapText>;
  objetos: ObjetoPrancha[];
  indice: IndiceEspacial;
  pixi: typeof import("pixi.js");
};

export function CanvasPrancha(props: Props) {
  const hospedeiro = useRef<HTMLDivElement>(null);
  const cena = useRef<Cena | null>(null);
  const propsAtuais = useRef(props);
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const interacao = useRef({
    arrastando: null as null | { tipo: "pan" | "mover" | "janela"; inicio: Ponto; tela: Ponto; ultimoTela: Ponto; ativo: boolean },
    pontos: [] as Ponto[],
    cursor: null as Ponto | null,
    encaixe: null as Ponto | null,
    espaco: false,
    toques: new Map<number, Ponto>(),
    pinca: null as null | { distancia: number; escala: number; centro: Ponto },
    ocultosMovendo: new Set<number>(),
  });

  useEffect(() => {
    propsAtuais.current = props;
  });

  // Monta o Pixi uma vez por documento (largura/altura da página).
  const { largura, altura } = props.doc;
  useEffect(() => {
    let cancelado = false;
    let montado: Cena | null = null;
    const host = hospedeiro.current!;
    (async () => {
      const pixi = await import("pixi.js");
      const app = new pixi.Application();
      try {
        await app.init({
          resizeTo: host, background: 0xffffff, antialias: true, preference: "webgl",
          resolution: Math.min(window.devicePixelRatio || 1, 2), autoDensity: true,
        });
      } catch {
        if (!cancelado) setErro("Este navegador não abriu o WebGL. Atualize o navegador ou ative a aceleração de hardware.");
        return;
      }
      if (cancelado) {
        app.destroy(true);
        return;
      }
      app.canvas.style.touchAction = "none";
      app.canvas.style.display = "block";
      host.appendChild(app.canvas);
      const mundo = new pixi.Container();
      const folha = new pixi.Graphics().rect(0, 0, largura, altura).fill(0xffffff).stroke({ color: 0xd4d4d8, pixelLine: true });
      const vetores = new pixi.Container();
      const textos = new pixi.Container();
      const [selecao, movendo, medicoes, rascunho] = [new pixi.Graphics(), new pixi.Graphics(), new pixi.Graphics(), new pixi.Graphics()];
      mundo.addChild(folha, vetores, textos, medicoes, selecao, movendo, rascunho);
      app.stage.addChild(mundo);
      montado = {
        app, mundo, fundo: null, vetores, textos, selecao, movendo, medicoes, rascunho, blocos: [], blocosTexto: [],
        textosPorId: new Map(), objetos: [], indice: new IndiceEspacial(largura, altura), pixi,
      };
      cena.current = montado;
      enquadrar();
      setPronto(true);
    })();
    return () => {
      cancelado = true;
      setPronto(false);
      cena.current = null;
      montado?.app.destroy(true, { children: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [largura, altura]);

  function enquadrar() {
    const c = cena.current;
    if (!c) return;
    const { width, height } = c.app.screen;
    const { largura, altura } = propsAtuais.current.doc;
    const escala = Math.min(width / largura, height / altura) * 0.94;
    c.mundo.scale.set(escala);
    c.mundo.position.set((width - largura * escala) / 2, (height - altura * escala) / 2);
    redesenharDependentesDoZoom();
  }

  // Sincroniza os objetos: redesenha só os blocos com alguma referência nova.
  const { objetos } = props.doc;
  useEffect(() => {
    const c = cena.current;
    if (!c || !pronto) return;
    const inicio = performance.now();
    const antes = c.objetos;
    if (antes.length === 0) c.indice = indexar(largura, altura, objetos);
    else c.indice.atualizar(antes, objetos);
    const blocos = Math.ceil(Math.max(objetos.length, antes.length) / BLOCO);
    for (let b = 0; b < blocos; b++) {
      let mudou = !c.blocos[b];
      for (let i = b * BLOCO; !mudou && i < Math.min((b + 1) * BLOCO, Math.max(objetos.length, antes.length)); i++) mudou = antes[i] !== objetos[i];
      if (mudou) desenharBloco(c, b, objetos);
    }
    c.objetos = objetos;
    aplicarVisibilidade();
    desenharSelecao();
    const host = hospedeiro.current;
    if (host) {
      host.dataset.objetos = String(objetos.filter((o) => !o.apagado).length);
      host.dataset.montagemMs = String(Math.round(performance.now() - inicio));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objetos, pronto]);

  function desenharBloco(c: Cena, b: number, objs: ObjetoPrancha[], ocultos = interacao.current.ocultosMovendo) {
    const { pixi } = c;
    const g = c.blocos[b] ?? c.vetores.addChild(new pixi.Graphics());
    c.blocos[b] = g;
    g.clear();
    const caixaTextos = c.blocosTexto[b] ?? c.textos.addChild(new pixi.Container());
    c.blocosTexto[b] = caixaTextos;
    const ocultas = propsAtuais.current.ocultas;
    // Agrupa por cor: um único stroke por cor e por bloco.
    const porCor = new Map<number, ObjetoPrancha[]>();
    const preenchidos = new Map<number, ObjetoPrancha[]>();
    for (let i = b * BLOCO; i < Math.min((b + 1) * BLOCO, objs.length); i++) {
      const o = objs[i];
      const texto = c.textosPorId.get(i);
      if (o?.tipo === "texto") {
        if (texto && (texto as unknown as { __obj?: ObjetoPrancha }).__obj === o) {
          texto.visible = !o.apagado && !ocultos.has(i) && !ocultas.has(o.estilo.cor);
          continue;
        }
        texto?.destroy();
        c.textosPorId.delete(i);
        if (o.apagado || o.oculto) continue;
        const t = new pixi.BitmapText({ text: o.texto, style: { fontFamily: "Arial", fontSize: TAMANHO_FONTE, fill: o.estilo.cor } });
        const fator = o.tamanho / TAMANHO_FONTE;
        t.scale.set(fator);
        t.pivot.set(0, TAMANHO_FONTE * 0.8);
        t.position.set(o.x, o.y);
        t.rotation = o.angulo;
        t.visible = !ocultos.has(i) && !ocultas.has(o.estilo.cor);
        (t as unknown as { __obj?: ObjetoPrancha }).__obj = o;
        caixaTextos.addChild(t);
        c.textosPorId.set(i, t);
        continue;
      }
      texto?.destroy();
      c.textosPorId.delete(i);
      if (!o || o.apagado || ocultos.has(i) || ocultas.has(o.estilo.cor)) continue;
      const mapa = o.preenchido ? preenchidos : porCor;
      const lista = mapa.get(o.estilo.cor);
      if (lista) lista.push(o);
      else mapa.set(o.estilo.cor, [o]);
    }
    const comFuros: ObjetoPrancha[] = [];
    for (const [cor, lista] of preenchidos) {
      let algum = false;
      for (const o of lista) {
        if (o.tipo !== "traco" || o.pontos.length < 6) continue;
        if (o.furos?.length) comFuros.push(o);
        else {
          g.poly(Array.from(o.pontos), true);
          algum = true;
        }
      }
      if (algum) g.fill({ color: cor });
    }
    // Preenchimento com furo vai um a um: o cut() recorta o último preenchimento desenhado.
    for (const o of comFuros) {
      if (o.tipo !== "traco") continue;
      g.poly(Array.from(o.pontos), true).fill({ color: o.estilo.cor });
      for (const f of o.furos ?? []) if (f.length >= 6) g.poly(Array.from(f), true).cut();
    }
    for (const [cor, lista] of porCor) {
      for (const o of lista) if (o.tipo === "traco") tracar(g, o.pontos, o.fechado);
      g.stroke({ color: cor, pixelLine: true });
    }
  }

  function tracar(g: Graphics, pts: ArrayLike<number>, fechado: boolean) {
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i + 1 < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    if (fechado) g.closePath();
  }

  function redesenharTudo() {
    const c = cena.current;
    if (!c) return;
    for (let b = 0; b < c.blocos.length; b++) desenharBloco(c, b, c.objetos);
  }

  // Camadas escondidas mudaram: redesenha os blocos.
  const { ocultas } = props;
  useEffect(() => {
    if (pronto) redesenharTudo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocultas, pronto]);

  // Fundo (imagem do PDF).
  const { fundo, mostrarFundo, mostrarVetores } = props;
  useEffect(() => {
    const c = cena.current;
    if (!c || !pronto) return;
    c.fundo?.destroy({ texture: true, textureSource: true });
    c.fundo = null;
    if (fundo) {
      const sprite = c.pixi.Sprite.from(fundo);
      sprite.width = largura;
      sprite.height = altura;
      c.mundo.addChildAt(sprite, 1);
      c.fundo = sprite;
    }
    aplicarVisibilidade();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fundo, pronto]);

  useEffect(() => {
    aplicarVisibilidade();
  }, [mostrarFundo, mostrarVetores, pronto]);

  function aplicarVisibilidade() {
    const c = cena.current;
    if (!c) return;
    const { mostrarFundo, mostrarVetores } = propsAtuais.current;
    if (c.fundo) {
      c.fundo.visible = mostrarFundo;
      c.fundo.alpha = mostrarVetores ? 0.35 : 1;
    }
    c.vetores.visible = mostrarVetores;
    // Texto minúsculo na tela só pesa: some quando o zoom está muito longe.
    c.textos.visible = mostrarVetores && c.mundo.scale.x * 8 > 3;
  }

  const { selecao } = props;
  useEffect(() => {
    desenharSelecao();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selecao, pronto]);

  function desenharSelecao() {
    const c = cena.current;
    if (!c) return;
    const g = c.selecao;
    g.clear();
    const caixas: number[][] = [];
    for (const id of propsAtuais.current.selecao) {
      const o = c.objetos[id];
      if (!o || o.apagado || interacao.current.ocultosMovendo.has(id)) continue;
      if (o.tipo === "traco") tracar(g, o.pontos, o.fechado);
      else if (!o.oculto) caixas.push([o.x, o.y - o.tamanho, o.texto.length * o.tamanho * 0.55, o.tamanho * 1.2]);
    }
    g.stroke({ color: COR_SELECAO, pixelLine: true });
    for (const [x, y, w, h] of caixas) g.rect(x, y, w, h);
    if (caixas.length) g.stroke({ color: COR_SELECAO, pixelLine: true });
  }

  const { medicoes } = props.doc;
  const { medicaoDestacada } = props;
  useEffect(() => {
    desenharMedicoes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medicoes, medicaoDestacada, pronto]);

  function desenharMedicoes() {
    const c = cena.current;
    if (!c) return;
    const g = c.medicoes;
    g.clear();
    const px = 1 / c.mundo.scale.x;
    for (const m of propsAtuais.current.doc.medicoes) {
      const cor = elementoPorId(m.elemento)?.cor ?? 0x52525b;
      const destaque = m.id === propsAtuais.current.medicaoDestacada;
      const largura = (destaque ? 4 : 2.5) * px;
      if (m.tipo === "contagem") {
        for (let i = 0; i + 1 < m.pontos.length; i += 2) g.circle(m.pontos[i], m.pontos[i + 1], (destaque ? 8 : 6) * px);
        g.fill({ color: cor, alpha: 0.35 }).stroke({ color: cor, width: largura });
      } else if (m.tipo === "area") {
        g.poly(m.pontos, true).fill({ color: cor, alpha: destaque ? 0.3 : 0.15 }).stroke({ color: cor, width: largura });
      } else {
        tracar(g, m.pontos, false);
        g.stroke({ color: cor, width: largura, cap: "round", join: "round" });
      }
    }
  }

  function redesenharDependentesDoZoom() {
    aplicarVisibilidade();
    desenharMedicoes();
    desenharRascunho();
  }

  function desenharRascunho() {
    const c = cena.current;
    if (!c) return;
    const g = c.rascunho;
    g.clear();
    const { ferramenta, doc } = propsAtuais.current;
    const it = interacao.current;
    const px = 1 / c.mundo.scale.x;
    const cursor = it.cursor;
    if (it.encaixe) g.rect(it.encaixe.x - 4 * px, it.encaixe.y - 4 * px, 8 * px, 8 * px).stroke({ color: 0x16a34a, width: 1.5 * px });
    const arr = it.arrastando;
    if (arr?.tipo === "janela" && arr.ativo && cursor) {
      const cruzando = cursor.x < arr.inicio.x;
      const caixa = caixaEntre(arr.inicio, cursor);
      g.rect(caixa.x0, caixa.y0, caixa.x1 - caixa.x0, caixa.y1 - caixa.y0)
        .fill({ color: cruzando ? 0x16a34a : COR_SELECAO, alpha: 0.08 })
        .stroke({ color: cruzando ? 0x16a34a : COR_SELECAO, width: px });
      return;
    }
    const pontos = it.pontos;
    if (pontos.length === 0 || !cursor) return;
    const todos = [...pontos, cursor];
    if (FERRAMENTAS_DE_DOIS_PONTOS.includes(ferramenta)) {
      const [a, b] = [pontos[0], cursor];
      const formas = {
        linha: () => linha(a, b), retangulo: () => retangulo(caixaEntre(a, b)), nuvem: () => nuvem(caixaEntre(a, b)),
        cota: () => cota(a, b, doc.escala), seta: () => seta(a, b), calibrar: () => linha(a, b),
      } as Record<string, () => ReturnType<typeof linha>>;
      for (const o of formas[ferramenta]?.() ?? []) if (o.tipo === "traco") tracar(g, o.pontos, o.fechado);
      g.stroke({ color: COR_RASCUNHO, width: 1.5 * px });
      return;
    }
    if (ferramenta === "contagem") {
      for (const p of pontos) g.circle(p.x, p.y, 6 * px);
      g.fill({ color: COR_RASCUNHO, alpha: 0.35 });
      return;
    }
    tracar(g, todos.flatMap((p) => [p.x, p.y]), ferramenta === "area");
    if (ferramenta === "area" && todos.length >= 3) g.fill({ color: COR_RASCUNHO, alpha: 0.12 });
    g.stroke({ color: COR_RASCUNHO, width: 2 * px });
    for (const p of pontos) g.circle(p.x, p.y, 3 * px);
    g.fill({ color: COR_RASCUNHO });
  }

  // Troca de ferramenta cancela o desenho em andamento.
  const { ferramenta } = props;
  useEffect(() => {
    interacao.current.pontos = [];
    desenharRascunho();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ferramenta]);

  // ---------- Entrada (mouse, toque e teclado) ----------
  useEffect(() => {
    if (!pronto) return;
    const c = cena.current!;
    const tela = c.app.canvas;
    const it = interacao.current;

    const local = (e: { clientX: number; clientY: number }): Ponto => {
      const r = tela.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const paraMundo = (p: Ponto): Ponto => ({ x: (p.x - c.mundo.x) / c.mundo.scale.x, y: (p.y - c.mundo.y) / c.mundo.scale.y });
    const desenhando = () => !["selecionar", "mao"].includes(propsAtuais.current.ferramenta);

    function pontoDaFerramenta(e: PointerEvent | MouseEvent, bruto: Ponto): Ponto {
      const escala = c.mundo.scale.x;
      let p = bruto;
      it.encaixe = null;
      if (desenhando()) {
        const v = c.indice.verticeProximo(c.objetos, bruto, ENCAIXE_PX / escala);
        if (v) p = it.encaixe = v;
      }
      const ancora = it.pontos.at(-1);
      if (e.shiftKey && ancora && desenhando()) p = travarAngulo(ancora, p);
      return p;
    }

    function zoomEm(telaP: Ponto, fator: number) {
      const antes = paraMundo(telaP);
      const escala = Math.min(400, Math.max(0.02, c.mundo.scale.x * fator));
      c.mundo.scale.set(escala);
      c.mundo.position.set(telaP.x - antes.x * escala, telaP.y - antes.y * escala);
      redesenharDependentesDoZoom();
    }

    function concluir() {
      const { ferramenta } = propsAtuais.current;
      const pts = it.pontos;
      const plano = pts.flatMap((p) => [p.x, p.y]);
      if (ferramenta === "comprimento" && pts.length >= 2) propsAtuais.current.aoMedir("comprimento", plano);
      if (ferramenta === "area" && pts.length >= 3) propsAtuais.current.aoMedir("area", plano);
      if (ferramenta === "contagem" && pts.length >= 1) propsAtuais.current.aoMedir("contagem", plano);
      it.pontos = [];
      desenharRascunho();
    }

    function cliqueDeDesenho(p: Ponto) {
      const { ferramenta, doc } = propsAtuais.current;
      if (ferramenta === "texto") {
        propsAtuais.current.aoTexto(p);
        return;
      }
      if (FERRAMENTAS_DE_DOIS_PONTOS.includes(ferramenta)) {
        if (it.pontos.length === 0) {
          it.pontos = [p];
          return;
        }
        const a = it.pontos[0];
        it.pontos = [];
        if (distancia(a, p) === 0) return;
        if (ferramenta === "calibrar") propsAtuais.current.aoCalibrar(a, p);
        else {
          const objetos = {
            linha: () => linha(a, p), retangulo: () => retangulo(caixaEntre(a, p)), nuvem: () => nuvem(caixaEntre(a, p)),
            cota: () => cota(a, p, doc.escala), seta: () => seta(a, p),
          }[ferramenta as "linha"]();
          if (objetos.length) propsAtuais.current.aoAcao({ tipo: "criar", objetos });
        }
        return;
      }
      // Área: clicar perto do primeiro ponto fecha o polígono.
      if (ferramenta === "area" && it.pontos.length >= 3 && distancia(it.pontos[0], p) * c.mundo.scale.x < ENCAIXE_PX) {
        concluir();
        return;
      }
      it.pontos = [...it.pontos, p];
    }

    function baixar(e: PointerEvent) {
      tela.setPointerCapture(e.pointerId);
      const t = local(e);
      it.toques.set(e.pointerId, t);
      if (it.toques.size === 2) {
        const [a, b] = [...it.toques.values()];
        it.arrastando = null;
        it.pinca = { distancia: distancia(a, b), escala: c.mundo.scale.x, centro: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
        return;
      }
      const bruto = paraMundo(t);
      const { ferramenta, selecao } = propsAtuais.current;
      const panear = e.button === 1 || it.espaco || ferramenta === "mao" || (e.pointerType === "touch" && !desenhando() && ferramenta !== "selecionar");
      if (panear) {
        it.arrastando = { tipo: "pan", inicio: bruto, tela: t, ultimoTela: t, ativo: true };
        return;
      }
      if (e.button !== 0) return;
      if (desenhando()) {
        cliqueDeDesenho(pontoDaFerramenta(e, bruto));
        desenharRascunho();
        return;
      }
      // Selecionar
      const alvo = c.indice.maisProximo(c.objetos, bruto, TOLERANCIA_PX / c.mundo.scale.x);
      if (alvo !== null) {
        let nova = selecao;
        if (e.shiftKey) nova = selecao.includes(alvo) ? selecao.filter((i) => i !== alvo) : [...selecao, alvo];
        else if (!selecao.includes(alvo)) nova = [alvo];
        if (nova !== selecao) propsAtuais.current.aoSelecionar(nova);
        if (nova.includes(alvo)) it.arrastando = { tipo: "mover", inicio: bruto, tela: t, ultimoTela: t, ativo: false };
      } else {
        if (!e.shiftKey && selecao.length) propsAtuais.current.aoSelecionar([]);
        it.arrastando = { tipo: e.pointerType === "touch" ? "pan" : "janela", inicio: bruto, tela: t, ultimoTela: t, ativo: e.pointerType === "touch" };
      }
    }

    function mover(e: PointerEvent) {
      const t = local(e);
      if (it.toques.has(e.pointerId)) it.toques.set(e.pointerId, t);
      if (it.pinca && it.toques.size === 2) {
        const [a, b] = [...it.toques.values()];
        const centro = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const alvo = it.pinca.escala * (distancia(a, b) / it.pinca.distancia);
        c.mundo.position.set(c.mundo.x + centro.x - it.pinca.centro.x, c.mundo.y + centro.y - it.pinca.centro.y);
        it.pinca.centro = centro;
        zoomEm(centro, alvo / c.mundo.scale.x);
        return;
      }
      const bruto = paraMundo(t);
      it.cursor = desenhando() ? pontoDaFerramenta(e, bruto) : bruto;
      propsAtuais.current.aoCursor?.(bruto);
      const arr = it.arrastando;
      if (arr) {
        if (!arr.ativo && distancia(arr.tela, t) > 4) {
          arr.ativo = true;
          if (arr.tipo === "mover") comecarMovimento();
        }
        if (arr.tipo === "pan") {
          c.mundo.position.set(c.mundo.x + t.x - arr.ultimoTela.x, c.mundo.y + t.y - arr.ultimoTela.y);
        } else if (arr.tipo === "mover" && arr.ativo) {
          c.movendo.position.set(bruto.x - arr.inicio.x, bruto.y - arr.inicio.y);
        }
        arr.ultimoTela = t;
      }
      desenharRascunho();
    }

    function comecarMovimento() {
      const ids = propsAtuais.current.selecao;
      it.ocultosMovendo = new Set(ids);
      const g = c.movendo;
      g.clear();
      g.position.set(0, 0);
      for (const id of ids) {
        const o = c.objetos[id];
        if (o?.tipo === "traco") tracar(g, o.pontos, o.fechado);
        else if (o?.tipo === "texto") g.rect(o.x, o.y - o.tamanho, o.texto.length * o.tamanho * 0.55, o.tamanho * 1.2);
      }
      g.stroke({ color: COR_SELECAO, pixelLine: true });
      for (const b of new Set(ids.map((i) => Math.floor(i / BLOCO)))) desenharBloco(c, b, c.objetos);
      desenharSelecao();
    }

    function soltar(e: PointerEvent) {
      it.toques.delete(e.pointerId);
      if (it.toques.size < 2) it.pinca = null;
      const arr = it.arrastando;
      it.arrastando = null;
      if (!arr) return;
      const fim = paraMundo(local(e));
      if (arr.tipo === "mover" && arr.ativo) {
        const ids = [...it.ocultosMovendo];
        it.ocultosMovendo = new Set();
        c.movendo.clear();
        const dx = fim.x - arr.inicio.x, dy = fim.y - arr.inicio.y;
        if (dx === 0 && dy === 0) for (const b of new Set(ids.map((i) => Math.floor(i / BLOCO)))) desenharBloco(c, b, c.objetos);
        else propsAtuais.current.aoAcao({ tipo: "mover", ids, dx, dy });
      } else if (arr.tipo === "janela" && arr.ativo) {
        const cruzando = fim.x < arr.inicio.x;
        const ids = c.indice.naJanela(c.objetos, caixaEntre(arr.inicio, fim), cruzando)
          .filter((i) => !propsAtuais.current.ocultas.has(c.objetos[i].estilo.cor));
        const atual = propsAtuais.current.selecao;
        propsAtuais.current.aoSelecionar(e.shiftKey ? [...new Set([...atual, ...ids])] : ids);
      }
      desenharRascunho();
    }

    function duploClique(e: MouseEvent) {
      const { ferramenta } = propsAtuais.current;
      if (ferramenta === "comprimento" || ferramenta === "area") {
        // O duplo clique já registrou um ponto repetido no segundo clique: tira antes de concluir.
        const pts = it.pontos;
        if (pts.length >= 2 && distancia(pts.at(-1)!, pts.at(-2)!) * c.mundo.scale.x < 3) it.pontos = pts.slice(0, -1);
        concluir();
        return;
      }
      if (ferramenta !== "selecionar") return;
      const alvo = c.indice.maisProximo(c.objetos, paraMundo(local(e)), TOLERANCIA_PX / c.mundo.scale.x);
      if (alvo !== null && c.objetos[alvo].tipo === "texto") propsAtuais.current.aoEditarTexto(alvo);
    }

    function roda(e: WheelEvent) {
      e.preventDefault();
      if (e.ctrlKey || !e.shiftKey) zoomEm(local(e), Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 30 : 1)));
      else c.mundo.position.set(c.mundo.x - e.deltaY, c.mundo.y);
    }

    function tecla(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null;
      if (alvo && (alvo.closest("input, textarea, select, [contenteditable=true]") || alvo.closest("dialog[open]"))) return;
      if (e.code === "Space") {
        it.espaco = e.type === "keydown";
        if (e.type === "keydown" && alvo?.tagName !== "BUTTON") e.preventDefault();
        return;
      }
      if (e.type !== "keydown") return;
      if (e.key === "Escape") {
        it.pontos = [];
        desenharRascunho();
      } else if (e.key === "Enter") concluir();
      else if (e.key === "Backspace" && it.pontos.length) {
        it.pontos = it.pontos.slice(0, -1);
        desenharRascunho();
        e.preventDefault();
      } else if (e.key === "f" && !e.ctrlKey && !e.metaKey) enquadrar();
    }

    function sair() {
      it.cursor = null;
      it.encaixe = null;
      propsAtuais.current.aoCursor?.(null);
      desenharRascunho();
    }

    tela.addEventListener("pointerdown", baixar);
    tela.addEventListener("pointermove", mover);
    tela.addEventListener("pointerup", soltar);
    tela.addEventListener("pointercancel", soltar);
    tela.addEventListener("pointerleave", sair);
    tela.addEventListener("dblclick", duploClique);
    tela.addEventListener("wheel", roda, { passive: false });
    window.addEventListener("keydown", tecla);
    window.addEventListener("keyup", tecla);
    const enquadrarDeFora = () => enquadrar();
    hospedeiro.current?.addEventListener("prancha:enquadrar", enquadrarDeFora);
    const host = hospedeiro.current;
    return () => {
      tela.removeEventListener("pointerdown", baixar);
      tela.removeEventListener("pointermove", mover);
      tela.removeEventListener("pointerup", soltar);
      tela.removeEventListener("pointercancel", soltar);
      tela.removeEventListener("pointerleave", sair);
      tela.removeEventListener("dblclick", duploClique);
      tela.removeEventListener("wheel", roda);
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("keyup", tecla);
      host?.removeEventListener("prancha:enquadrar", enquadrarDeFora);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pronto]);

  const cursor = props.ferramenta === "mao" ? "cursor-grab" : props.ferramenta === "selecionar" ? "cursor-default" : "cursor-crosshair";
  return (
    <div
      ref={hospedeiro}
      role="application"
      aria-label="Prancha editável. Roda do mouse: zoom; espaço ou botão do meio: arrastar; F: enquadrar; Esc: cancelar; Enter: concluir a medição."
      data-pronto={pronto || undefined}
      className={`prancha-canvas relative size-full overflow-hidden bg-surface-muted ${cursor}`}
    >
      {erro ? <p role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-danger">{erro}</p> : null}
    </div>
  );
}

/** Pede ao canvas para enquadrar a página inteira (botão "Enquadrar"). */
export function enquadrarPrancha(host: HTMLElement | null) {
  host?.querySelector(".prancha-canvas")?.dispatchEvent(new Event("prancha:enquadrar"));
}
