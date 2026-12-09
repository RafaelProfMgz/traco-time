"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Documento } from "./documento";
import { denominadorDeclarado } from "./escala";
import { extrairTextos, extrairVetores, LIMITE_SEGMENTOS, type CodigosPdf, type ItemDeTexto } from "./extracao";

/**
 * Leitura do PDF no navegador com o pdf.js. O arquivo não sai da máquina: nada é enviado à API nem a terceiros.
 */

let pdfjs: Promise<typeof import("pdfjs-dist")> | null = null;

function carregarPdfjs() {
  pdfjs ??= import("pdfjs-dist").then((m) => {
    if (!m.GlobalWorkerOptions.workerPort) {
      m.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    }
    return m;
  });
  return pdfjs;
}

export async function impressaoDigital(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function abrirPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  const { getDocument } = await carregarPdfjs();
  // Cópia: o pdf.js transfere o buffer para o worker e o original fica inutilizável.
  return getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
}

export type ResultadoLeitura = {
  doc: Documento;
  segmentos: number;
  truncada: boolean;
  /** Página sem vetores (escaneada): só a imagem de fundo serve para medir. */
  semVetores: boolean;
  /** Textos que o CAD já desenhou como traço (ficam só para busca). */
  textosOcultos: number;
  milissegundos: number;
};

export async function lerPagina(
  pdf: PDFDocumentProxy,
  numero: number,
  arquivo: Documento["arquivo"],
  limite = LIMITE_SEGMENTOS,
): Promise<ResultadoLeitura> {
  const inicio = performance.now();
  const { OPS } = await carregarPdfjs();
  const pagina = await pdf.getPage(numero);
  const viewport = pagina.getViewport({ scale: 1 });
  const [operacoes, conteudo] = await Promise.all([pagina.getOperatorList(), pagina.getTextContent()]);
  const vetores = extrairVetores(operacoes, OPS as unknown as CodigosPdf, viewport.transform, limite);
  const itens = conteudo.items.filter((i): i is ItemDeTexto & typeof i => "str" in i);
  const textos = extrairTextos(itens, viewport.transform, vetores.origens);
  const objetos = [...vetores.objetos, ...textos].map((o, id) => ({ ...o, id }));
  const declarada = textos.map((t) => (t.tipo === "texto" ? denominadorDeclarado(t.texto) : null)).find((d) => d !== null) ?? null;
  return {
    doc: {
      arquivo, pagina: numero, largura: viewport.width, altura: viewport.height,
      objetos, medicoes: [], escala: null, escalaDeclarada: declarada,
    },
    segmentos: vetores.segmentos,
    textosOcultos: textos.filter((t) => t.tipo === "texto" && t.oculto).length,
    truncada: vetores.truncada,
    semVetores: vetores.objetos.length === 0,
    milissegundos: Math.round(performance.now() - inicio),
  };
}

/** Imagem da página para o fundo (conferência e PDF escaneado). `escala` controla a resolução. */
export async function renderizarFundo(pdf: PDFDocumentProxy, numero: number, escala: number): Promise<HTMLCanvasElement> {
  const pagina = await pdf.getPage(numero);
  const viewport = pagina.getViewport({ scale: escala });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await pagina.render({ canvas, viewport }).promise;
  return canvas;
}
