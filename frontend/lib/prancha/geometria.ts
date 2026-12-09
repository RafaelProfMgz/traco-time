/**
 * Geometria plana da prancha. Coordenadas em pontos do PDF (1/72 polegada), origem no canto superior esquerdo.
 * Polilinhas são listas planas [x0, y0, x1, y1, …], o mesmo formato que a extração e o canvas usam.
 */

export type Ponto = { x: number; y: number };
export type Caixa = { x0: number; y0: number; x1: number; y1: number };

export const distancia = (a: Ponto, b: Ponto) => Math.hypot(b.x - a.x, b.y - a.y);

export function pontosDe(plano: ArrayLike<number>): Ponto[] {
  const pontos: Ponto[] = [];
  for (let i = 0; i + 1 < plano.length; i += 2) pontos.push({ x: plano[i], y: plano[i + 1] });
  return pontos;
}

export function plano(pontos: Ponto[]): number[] {
  return pontos.flatMap((p) => [p.x, p.y]);
}

/** Soma dos trechos; `fechada` inclui o trecho do último ponto de volta ao primeiro. */
export function comprimento(pts: ArrayLike<number>, fechada = false): number {
  let total = 0;
  for (let i = 2; i + 1 < pts.length; i += 2) total += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  if (fechada && pts.length >= 6) total += Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]);
  return total;
}

/** Área de um polígono simples pela fórmula do laço (sempre positiva). */
export function area(pts: ArrayLike<number>): number {
  if (pts.length < 6) return 0;
  let dobro = 0;
  const n = pts.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    dobro += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return Math.abs(dobro) / 2;
}

/** Área do contorno menos os recortes (vãos, poços). Recorte maior que o contorno não gera área negativa. */
export function areaComRecortes(contorno: ArrayLike<number>, recortes: ArrayLike<number>[] = []): number {
  return Math.max(0, area(contorno) - recortes.reduce((soma, r) => soma + area(r), 0));
}

export function caixaDe(pts: ArrayLike<number>): Caixa {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    if (pts[i] < x0) x0 = pts[i];
    if (pts[i] > x1) x1 = pts[i];
    if (pts[i + 1] < y0) y0 = pts[i + 1];
    if (pts[i + 1] > y1) y1 = pts[i + 1];
  }
  return { x0, y0, x1, y1 };
}

export function unirCaixas(a: Caixa, b: Caixa): Caixa {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

export const caixaDentro = (dentro: Caixa, fora: Caixa) =>
  dentro.x0 >= fora.x0 && dentro.y0 >= fora.y0 && dentro.x1 <= fora.x1 && dentro.y1 <= fora.y1;

export const caixasSeTocam = (a: Caixa, b: Caixa) => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

export function caixaEntre(a: Ponto, b: Ponto): Caixa {
  return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
}

export function distanciaAoSegmento(p: Ponto, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const quadrado = dx * dx + dy * dy;
  const t = quadrado === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / quadrado));
  return Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
}

/** Menor distância do ponto a qualquer trecho da polilinha. */
export function distanciaAPolilinha(p: Ponto, pts: ArrayLike<number>, fechada = false): number {
  if (pts.length === 2) return Math.hypot(p.x - pts[0], p.y - pts[1]);
  let menor = Infinity;
  for (let i = 2; i + 1 < pts.length; i += 2) menor = Math.min(menor, distanciaAoSegmento(p, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]));
  if (fechada && pts.length >= 6) menor = Math.min(menor, distanciaAoSegmento(p, pts[pts.length - 2], pts[pts.length - 1], pts[0], pts[1]));
  return menor;
}

/** Ponto dentro do polígono (par-ímpar). */
export function dentroDoPoligono(p: Ponto, pts: ArrayLike<number>): boolean {
  let dentro = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/**
 * Tira os pontos intermediários colineares (a linha reta desenhada em vários trechos vira um trecho só).
 * `tolerancia` é o desvio máximo, em pontos do PDF, para um ponto ainda contar como alinhado.
 */
export function simplificarColineares(pts: ArrayLike<number>, tolerancia = 0.05): number[] {
  const n = pts.length / 2;
  if (n <= 2) return Array.from(pts);
  const saida = [pts[0], pts[1]];
  for (let i = 1; i < n - 1; i++) {
    const ax = saida[saida.length - 2], ay = saida[saida.length - 1];
    const bx = pts[2 * i], by = pts[2 * i + 1];
    const cx = pts[2 * i + 2], cy = pts[2 * i + 3];
    if (bx === ax && by === ay) continue;
    const alinhado = distanciaAoSegmento({ x: bx, y: by }, ax, ay, cx, cy) <= tolerancia;
    // Só junta quando o ponto do meio fica entre os outros dois (volta para trás não é reta).
    const entre = (bx - ax) * (cx - bx) + (by - ay) * (cy - by) > 0;
    if (!(alinhado && entre)) saida.push(bx, by);
  }
  saida.push(pts[pts.length - 2], pts[pts.length - 1]);
  return saida;
}

/** Curva de Bézier cúbica em `passos` trechos retos (sem o ponto inicial, que já está na polilinha). */
export function achatarBezier(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, passos = 8,
): number[] {
  const saida: number[] = [];
  for (let i = 1; i <= passos; i++) {
    const t = i / passos, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    saida.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
  }
  return saida;
}

/** Aplica a matriz afim [a, b, c, d, e, f] do PDF a um ponto. */
export function aplicarMatriz(m: ArrayLike<number>, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** m1 × m2 (aplicar m2 depois de m1, como no `cm` do PDF). */
export function multiplicarMatrizes(m1: ArrayLike<number>, m2: ArrayLike<number>): number[] {
  return [
    m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

/** Encaixa o ponto em 0°, 45° ou 90° a partir da âncora (Shift ao desenhar). */
export function travarAngulo(ancora: Ponto, p: Ponto): Ponto {
  const dx = p.x - ancora.x, dy = p.y - ancora.y;
  const angulo = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const raio = Math.hypot(dx, dy);
  return { x: ancora.x + Math.cos(angulo) * raio, y: ancora.y + Math.sin(angulo) * raio };
}
