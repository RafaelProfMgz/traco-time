import { achatarBezier, aplicarMatriz, area, dentroDoPoligono, multiplicarMatrizes, simplificarColineares } from "./geometria";
import type { NovoObjeto, Rotulo, Traco } from "./documento";

/**
 * Converte a lista de operações de uma página (pdf.js `getOperatorList`) em objetos editáveis.
 * Função pura: recebe os códigos de operação do pdf.js por parâmetro, para rodar no navegador e nos testes.
 */

/** Os códigos que a extração usa (subconjunto de `OPS` do pdf.js). */
export type CodigosPdf = {
  save: number; restore: number; transform: number; setLineWidth: number;
  setStrokeRGBColor: number; setFillRGBColor: number;
  paintFormXObjectBegin: number; paintFormXObjectEnd: number; constructPath: number;
  stroke: number; closeStroke: number; fill: number; eoFill: number; fillStroke: number; eoFillStroke: number;
  closeFillStroke: number; closeEOFillStroke: number; endPath: number;
  beginText: number; setTextMatrix: number; moveText: number; setLeadingMoveText: number; nextLine: number; setLeading: number;
  showText: number; showSpacedText: number; nextLineShowText: number; nextLineSetSpacingShowText: number; setTextRenderingMode: number;
};

/** Códigos do desenho de caminho dentro do buffer do `constructPath` (DrawOPS do pdf.js). */
const MOVER = 0, LINHA = 1, CURVA = 2, QUADRATICA = 3, FECHAR = 4;

export type ItemDeTexto = { str: string; transform: number[] };

export type Extracao = {
  objetos: NovoObjeto[];
  segmentos: number;
  textos: number;
  /** A página passou do limite e a extração parou: o resto fica só no PDF de fundo. */
  truncada: boolean;
};

/**
 * Onde começa cada trecho de texto da página, separado por visível e invisível (modo de renderização 3).
 * O AutoCAD exporta o texto SHX como traços e repete o texto invisível por cima, só para a busca.
 */
export type OrigensDeTexto = { visiveis: number[]; invisiveis: number[] };

/** Teto de segmentos por página: acima disso o navegador fica lento demais para editar. */
export const LIMITE_SEGMENTOS = 1_500_000;

const hexParaNumero = (hex: unknown) => (typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0);

type Estado = { ctm: number[]; traco: number; preenchimento: number; espessura: number; modoTexto: number };

export function extrairVetores(
  operacoes: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> },
  codigos: CodigosPdf,
  /** Matriz da viewport em escala 1 (pdf.js `viewport.transform`): leva do espaço do PDF ao da tela, com y para baixo. */
  matrizDaPagina: number[],
  limite = LIMITE_SEGMENTOS,
): Omit<Extracao, "textos"> & { origens: OrigensDeTexto } {
  const objetos: NovoObjeto[] = [];
  const pilha: Estado[] = [];
  let estado: Estado = { ctm: matrizDaPagina, traco: 0, preenchimento: 0, espessura: 1, modoTexto: 0 };
  const origens: OrigensDeTexto = { visiveis: [], invisiveis: [] };
  // Matriz da linha de texto (Tlm) e entrelinha; o trecho começa na origem da Tlm (suficiente para casar com o pdf.js).
  let tlm: ArrayLike<number> = [1, 0, 0, 1, 0, 0];
  let entrelinha = 0;
  const registrarTexto = () => {
    const [x, y] = aplicarMatriz(multiplicarMatrizes(tlm, estado.ctm), 0, 0);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    (estado.modoTexto === 3 ? origens.invisiveis : origens.visiveis).push(x, y);
  };
  const proximaLinha = () => {
    tlm = multiplicarMatrizes([1, 0, 0, 1, 0, -entrelinha], tlm);
  };
  let segmentos = 0;
  let truncada = false;
  const pintar = new Map<number, { contorno: boolean; preenche: boolean }>([
    [codigos.stroke, { contorno: true, preenche: false }],
    [codigos.closeStroke, { contorno: true, preenche: false }],
    [codigos.fill, { contorno: false, preenche: true }],
    [codigos.eoFill, { contorno: false, preenche: true }],
    [codigos.fillStroke, { contorno: true, preenche: true }],
    [codigos.eoFillStroke, { contorno: true, preenche: true }],
    [codigos.closeFillStroke, { contorno: true, preenche: true }],
    [codigos.closeEOFillStroke, { contorno: true, preenche: true }],
  ]);

  for (let k = 0; k < operacoes.fnArray.length && !truncada; k++) {
    const fn = operacoes.fnArray[k];
    const args = operacoes.argsArray[k] as unknown[] | null;
    switch (fn) {
      case codigos.save:
        pilha.push(estado);
        estado = { ...estado };
        break;
      case codigos.restore:
        estado = pilha.pop() ?? estado;
        break;
      case codigos.transform:
        estado = { ...estado, ctm: multiplicarMatrizes(args as number[], estado.ctm) };
        break;
      case codigos.paintFormXObjectBegin: {
        pilha.push(estado);
        const matriz = args?.[0] as number[] | null;
        estado = matriz ? { ...estado, ctm: multiplicarMatrizes(matriz, estado.ctm) } : { ...estado };
        break;
      }
      case codigos.paintFormXObjectEnd:
        estado = pilha.pop() ?? estado;
        break;
      case codigos.setLineWidth:
        estado = { ...estado, espessura: Number(args?.[0]) || 0 };
        break;
      case codigos.setStrokeRGBColor:
        estado = { ...estado, traco: hexParaNumero(args?.[0]) };
        break;
      case codigos.setFillRGBColor:
        estado = { ...estado, preenchimento: hexParaNumero(args?.[0]) };
        break;
      case codigos.setTextRenderingMode:
        estado = { ...estado, modoTexto: Number(args?.[0]) || 0 };
        break;
      case codigos.beginText:
        tlm = [1, 0, 0, 1, 0, 0];
        break;
      case codigos.setTextMatrix:
        // getOperatorList entrega [Float32Array], com os seis valores dentro do primeiro argumento.
        tlm = args![0] as Float32Array;
        break;
      case codigos.setLeading:
        entrelinha = Number(args?.[0]) || 0;
        break;
      case codigos.moveText:
      case codigos.setLeadingMoveText: {
        const [tx, ty] = args as number[];
        if (fn === codigos.setLeadingMoveText) entrelinha = -ty;
        tlm = multiplicarMatrizes([1, 0, 0, 1, tx, ty], tlm);
        break;
      }
      case codigos.nextLine:
        proximaLinha();
        break;
      case codigos.nextLineShowText:
      case codigos.nextLineSetSpacingShowText:
        proximaLinha();
        registrarTexto();
        break;
      case codigos.showText:
      case codigos.showSpacedText:
        registrarTexto();
        break;
      case codigos.constructPath: {
        const modo = pintar.get(args?.[0] as number);
        const buffer = (args?.[1] as (Float32Array | null)[] | undefined)?.[0];
        if (!modo || !buffer) break; // endPath (recorte) ou caminho vazio
        // Preenchimento branco sem contorno é máscara de fundo: o canvas já é branco.
        if (!modo.contorno && estado.preenchimento === 0xffffff) break;
        const escalaCtm = Math.sqrt(Math.abs(estado.ctm[0] * estado.ctm[3] - estado.ctm[1] * estado.ctm[2]));
        const estilo = {
          cor: modo.contorno ? estado.traco : estado.preenchimento,
          espessura: Math.max(estado.espessura * escalaCtm, 0),
        };
        const subs = [...subcaminhos(buffer, estado.ctm)]
          .map((s) => ({ pontos: simplificarColineares(s.pontos), fechado: s.fechado || modo.preenche }))
          .filter((s) => s.pontos.length >= 4);
        for (const s of subs) segmentos += s.pontos.length / 2 - 1 + (s.fechado ? 1 : 0);
        const novos: Omit<Traco, "id">[] = modo.preenche && subs.length > 1
          ? comFuros(subs.map((s) => s.pontos)).map(({ contorno, furos }) => ({
            tipo: "traco", pontos: new Float32Array(contorno), fechado: true, preenchido: true, estilo, autoria: "pdf",
            ...(furos.length ? { furos: furos.map((f) => new Float32Array(f)) } : {}),
          }))
          : subs.map((s) => ({ tipo: "traco", pontos: new Float32Array(s.pontos), fechado: s.fechado, preenchido: modo.preenche, estilo, autoria: "pdf" }));
        objetos.push(...novos);
        if (segmentos > limite) truncada = true;
        break;
      }
    }
  }
  return { objetos, segmentos, truncada, origens };
}

/**
 * Regra par-ímpar do preenchimento: um subcaminho dentro de um número ímpar de outros é furo
 * do menor contorno que o contém (o miolo do "O"); dentro de um número par, é contorno novo (a ilha dentro do furo).
 */
export function comFuros(subs: number[][]): { contorno: number[]; furos: number[][] }[] {
  const ordenados = subs.map((pontos) => ({ pontos, area: area(pontos) })).sort((a, b) => b.area - a.area);
  const resultado: { contorno: number[]; furos: number[][] }[] = [];
  const contornos: { indice: number; pontos: number[]; profundidade: number }[] = [];
  for (const s of ordenados) {
    const p = { x: s.pontos[0], y: s.pontos[1] };
    // O menor que contém o ponto é o último na ordem por área decrescente.
    const pais = contornos.filter((c) => dentroDoPoligono(p, c.pontos));
    const pai = pais.at(-1);
    const profundidade = pai ? pai.profundidade + 1 : 0;
    if (profundidade % 2 === 1 && pai) {
      resultado[pai.indice].furos.push(s.pontos);
      contornos.push({ indice: pai.indice, pontos: s.pontos, profundidade });
    } else {
      resultado.push({ contorno: s.pontos, furos: [] });
      contornos.push({ indice: resultado.length - 1, pontos: s.pontos, profundidade });
    }
  }
  return resultado;
}

function* subcaminhos(buffer: Float32Array, ctm: number[]) {
  let atual: number[] = [];
  let fechado = false;
  let inicio: [number, number] = [0, 0];
  let ultimo: [number, number] = [0, 0];
  const emitir = function* () {
    if (atual.length >= 4) yield { pontos: atual, fechado };
    atual = [];
    fechado = false;
  };
  for (let i = 0; i < buffer.length; ) {
    const op = buffer[i++];
    if (op === MOVER) {
      yield* emitir();
      ultimo = inicio = [buffer[i++], buffer[i++]];
      atual.push(...aplicarMatriz(ctm, ...ultimo));
    } else if (op === LINHA) {
      ultimo = [buffer[i++], buffer[i++]];
      if (atual.length === 0) atual.push(...aplicarMatriz(ctm, ...inicio));
      atual.push(...aplicarMatriz(ctm, ...ultimo));
    } else if (op === CURVA) {
      const [x1, y1, x2, y2, x3, y3] = [buffer[i++], buffer[i++], buffer[i++], buffer[i++], buffer[i++], buffer[i++]];
      if (atual.length === 0) atual.push(...aplicarMatriz(ctm, ...ultimo));
      const reta = achatarBezier(ultimo[0], ultimo[1], x1, y1, x2, y2, x3, y3);
      for (let j = 0; j < reta.length; j += 2) atual.push(...aplicarMatriz(ctm, reta[j], reta[j + 1]));
      ultimo = [x3, y3];
    } else if (op === QUADRATICA) {
      const [qx, qy, x3, y3] = [buffer[i++], buffer[i++], buffer[i++], buffer[i++]];
      const [x0, y0] = ultimo;
      const reta = achatarBezier(x0, y0, x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x3 + (2 / 3) * (qx - x3), y3 + (2 / 3) * (qy - y3), x3, y3);
      if (atual.length === 0) atual.push(...aplicarMatriz(ctm, ...ultimo));
      for (let j = 0; j < reta.length; j += 2) atual.push(...aplicarMatriz(ctm, reta[j], reta[j + 1]));
      ultimo = [x3, y3];
    } else if (op === FECHAR) {
      fechado = true;
      yield* emitir();
      ultimo = inicio;
    } else {
      break; // código desconhecido: para de ler este caminho em vez de inventar pontos
    }
  }
  yield* emitir();
}

/** Casa pontos por proximidade com uma grade de células de `tolerancia`. */
function casador(pontos: number[], tolerancia: number) {
  const grade = new Set<string>();
  for (let i = 0; i + 1 < pontos.length; i += 2) grade.add(`${Math.round(pontos[i] / tolerancia)}:${Math.round(pontos[i + 1] / tolerancia)}`);
  return (x: number, y: number) => {
    const cx = Math.round(x / tolerancia), cy = Math.round(y / tolerancia);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (grade.has(`${cx + dx}:${cy + dy}`)) return true;
    return false;
  };
}

/**
 * Textos da página (pdf.js `getTextContent`) como rótulos editáveis, na mesma escala dos vetores.
 * Texto que só existe invisível (o CAD já o desenhou como traço) vira `oculto`: vale para busca e contagem, sem desenhar de novo.
 */
export function extrairTextos(itens: ItemDeTexto[], matrizDaPagina: number[], origens?: OrigensDeTexto): Omit<Rotulo, "id">[] {
  const invisivel = origens?.invisiveis.length ? casador(origens.invisiveis, 0.75) : null;
  const visivel = origens?.visiveis.length ? casador(origens.visiveis, 0.75) : null;
  return itens
    .filter((t) => t.str.trim().length > 0)
    .map((t) => {
      const m = multiplicarMatrizes(t.transform, matrizDaPagina);
      const tamanho = Math.hypot(m[2], m[3]);
      const oculto = Boolean(invisivel?.(m[4], m[5]) && !visivel?.(m[4], m[5]));
      return {
        tipo: "texto", x: m[4], y: m[5], tamanho: tamanho || 1, angulo: Math.atan2(m[1], m[0]), texto: t.str,
        estilo: { cor: 0, espessura: 0 }, autoria: "pdf", ...(oculto ? { oculto } : {}),
      };
    });
}
