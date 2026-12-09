import type { ObjetoPrancha } from "./documento";
import {
  caixaDe, caixaDentro, caixasSeTocam, distanciaAPolilinha, dentroDoPoligono, type Caixa, type Ponto,
} from "./geometria";

/** Caixa de um objeto. Texto usa uma caixa aproximada pela quantidade de letras (só para clique e seleção). */
export function caixaDoObjeto(o: ObjetoPrancha): Caixa {
  if (o.tipo === "traco") return caixaDe(o.pontos);
  const largura = o.texto.length * o.tamanho * 0.55;
  const cos = Math.cos(o.angulo), sen = Math.sin(o.angulo);
  const xs = [0, largura * cos, -o.tamanho * -sen, largura * cos + o.tamanho * sen].map((d) => o.x + d);
  const ys = [0, largura * sen, -o.tamanho * cos, largura * sen - o.tamanho * cos].map((d) => o.y + d);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * Grade uniforme sobre a página: cada célula guarda os objetos cuja caixa a toca. Um clique só testa
 * a célula embaixo do cursor, então a seleção continua instantânea com centenas de milhares de traços.
 */
export class IndiceEspacial {
  private celulas = new Map<number, number[]>();
  private caixas: (Caixa | undefined)[] = [];
  private readonly colunas: number;

  constructor(
    private readonly largura: number,
    private readonly altura: number,
    private readonly lado = Math.max(8, Math.sqrt((largura * altura) / 20_000)),
  ) {
    this.colunas = Math.ceil(largura / lado) + 1;
  }

  private faixa(c: Caixa) {
    const limitar = (v: number, max: number) => Math.max(0, Math.min(max, Math.floor(v / this.lado)));
    const maxX = Math.ceil(this.largura / this.lado), maxY = Math.ceil(this.altura / this.lado);
    return { cx0: limitar(c.x0, maxX), cy0: limitar(c.y0, maxY), cx1: limitar(c.x1, maxX), cy1: limitar(c.y1, maxY) };
  }

  inserir(o: ObjetoPrancha) {
    if (o.apagado) return;
    const caixa = caixaDoObjeto(o);
    this.caixas[o.id] = caixa;
    const { cx0, cy0, cx1, cy1 } = this.faixa(caixa);
    for (let y = cy0; y <= cy1; y++)
      for (let x = cx0; x <= cx1; x++) {
        const chave = y * this.colunas + x;
        const lista = this.celulas.get(chave);
        if (lista) lista.push(o.id);
        else this.celulas.set(chave, [o.id]);
      }
  }

  remover(id: number) {
    const caixa = this.caixas[id];
    if (!caixa) return;
    const { cx0, cy0, cx1, cy1 } = this.faixa(caixa);
    for (let y = cy0; y <= cy1; y++)
      for (let x = cx0; x <= cx1; x++) {
        const lista = this.celulas.get(y * this.colunas + x);
        const pos = lista?.indexOf(id) ?? -1;
        if (lista && pos >= 0) lista.splice(pos, 1);
      }
    this.caixas[id] = undefined;
  }

  /** Reindexa só os objetos que mudaram de referência entre duas listas. */
  atualizar(antes: ObjetoPrancha[], depois: ObjetoPrancha[]) {
    const n = Math.max(antes.length, depois.length);
    for (let i = 0; i < n; i++) {
      if (antes[i] === depois[i]) continue;
      if (antes[i]) this.remover(i);
      if (depois[i]) this.inserir(depois[i]);
    }
  }

  candidatos(c: Caixa): Set<number> {
    const { cx0, cy0, cx1, cy1 } = this.faixa(c);
    const saida = new Set<number>();
    for (let y = cy0; y <= cy1; y++)
      for (let x = cx0; x <= cx1; x++) for (const id of this.celulas.get(y * this.colunas + x) ?? []) saida.add(id);
    return saida;
  }

  /** Objeto mais próximo do ponto dentro da tolerância (em pontos do PDF), ou `null`. Texto e área preenchida contam por dentro. */
  maisProximo(objetos: ObjetoPrancha[], p: Ponto, tolerancia: number): number | null {
    let melhor: number | null = null;
    let menor = tolerancia;
    const area = { x0: p.x - tolerancia, y0: p.y - tolerancia, x1: p.x + tolerancia, y1: p.y + tolerancia };
    for (const id of this.candidatos(area)) {
      const o = objetos[id];
      if (!o || o.apagado) continue;
      let d: number;
      if (o.tipo === "texto") {
        if (o.oculto) continue; // o clique pega o traço desenhado, não o texto invisível
        const c = this.caixas[id]!;
        d = p.x >= c.x0 && p.x <= c.x1 && p.y >= c.y0 && p.y <= c.y1 ? 0 : Infinity;
      } else {
        d = distanciaAPolilinha(p, o.pontos, o.fechado);
        if (o.preenchido && o.fechado && d > 0 && dentroDoPoligono(p, o.pontos)) d = tolerancia * 0.99;
      }
      if (d <= menor) {
        menor = d;
        melhor = id;
      }
    }
    return melhor;
  }

  /** Objetos inteiramente dentro do retângulo (seleção por janela) ou que o tocam (`cruzando`). */
  naJanela(objetos: ObjetoPrancha[], janela: Caixa, cruzando = false): number[] {
    const saida: number[] = [];
    for (const id of this.candidatos(janela)) {
      const caixa = this.caixas[id];
      if (!caixa || objetos[id]?.apagado) continue;
      if (cruzando ? caixasSeTocam(caixa, janela) : caixaDentro(caixa, janela)) saida.push(id);
    }
    return saida.sort((a, b) => a - b);
  }

  /** Vértice mais próximo (para o cursor "grudar" em cantos e pontas de linha ao medir). */
  verticeProximo(objetos: ObjetoPrancha[], p: Ponto, tolerancia: number): Ponto | null {
    let melhor: Ponto | null = null;
    let menor = tolerancia;
    const area = { x0: p.x - tolerancia, y0: p.y - tolerancia, x1: p.x + tolerancia, y1: p.y + tolerancia };
    for (const id of this.candidatos(area)) {
      const o = objetos[id];
      if (!o || o.apagado || o.tipo !== "traco") continue;
      for (let i = 0; i + 1 < o.pontos.length; i += 2) {
        const d = Math.hypot(o.pontos[i] - p.x, o.pontos[i + 1] - p.y);
        if (d < menor) {
          menor = d;
          melhor = { x: o.pontos[i], y: o.pontos[i + 1] };
        }
      }
    }
    return melhor;
  }
}

export function indexar(largura: number, altura: number, objetos: ObjetoPrancha[]): IndiceEspacial {
  const indice = new IndiceEspacial(largura, altura);
  for (const o of objetos) indice.inserir(o);
  return indice;
}
