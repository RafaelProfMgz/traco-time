import type { Estilo, NovoObjeto } from "./documento";
import { emMetros, type Escala } from "./escala";
import { distancia, type Caixa, type Ponto } from "./geometria";

/**
 * Formas prontas de desenho técnico que o usuário (ou a IA, por comando) põe na prancha.
 * Cada função devolve objetos novos; nada aqui mexe nos traços do PDF.
 */

export type Forma = "linha" | "retangulo" | "nuvem" | "cota" | "seta" | "eixo" | "texto";

export const FORMAS: { id: Forma; nome: string; descricao: string }[] = [
  { id: "linha", nome: "Linha", descricao: "Segmento reto entre dois pontos." },
  { id: "retangulo", nome: "Retângulo", descricao: "Contorno fechado a partir de dois cantos." },
  { id: "nuvem", nome: "Nuvem de revisão", descricao: "Contorno em arcos que marca o trecho alterado." },
  { id: "cota", nome: "Cota", descricao: "Linha de cota com o valor medido pela escala calibrada." },
  { id: "seta", nome: "Seta", descricao: "Seta para chamar atenção a um ponto." },
  { id: "eixo", nome: "Eixo", descricao: "Linha de eixo com o rótulo num círculo na ponta." },
  { id: "texto", nome: "Texto", descricao: "Anotação livre." },
];

export const ESTILO_ANOTACAO: Estilo = { cor: 0xd6336c, espessura: 1 };

const traco = (pontos: number[], estilo: Estilo, fechado = false): NovoObjeto => ({
  tipo: "traco", pontos: new Float32Array(pontos), fechado, preenchido: false, estilo, autoria: "usuario",
});

export const texto = (p: Ponto, conteudo: string, tamanho: number, estilo: Estilo, angulo = 0): NovoObjeto => ({
  tipo: "texto", x: p.x, y: p.y, tamanho, angulo, texto: conteudo, estilo, autoria: "usuario",
});

export function linha(a: Ponto, b: Ponto, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  return [traco([a.x, a.y, b.x, b.y], estilo)];
}

export function retangulo(c: Caixa, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  return [traco([c.x0, c.y0, c.x1, c.y0, c.x1, c.y1, c.x0, c.y1], estilo, true)];
}

/** Nuvem de revisão: arcos para fora ao longo do retângulo, com raio proporcional ao tamanho. */
export function nuvem(c: Caixa, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  const largura = c.x1 - c.x0, altura = c.y1 - c.y0;
  if (largura <= 0 || altura <= 0) return [];
  const raio = Math.max(2, Math.min(largura, altura) / 8);
  const cantos: Ponto[] = [{ x: c.x0, y: c.y0 }, { x: c.x1, y: c.y0 }, { x: c.x1, y: c.y1 }, { x: c.x0, y: c.y1 }];
  const pontos: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a = cantos[k], b = cantos[(k + 1) % 4];
    const lado = distancia(a, b);
    const arcos = Math.max(1, Math.round(lado / (raio * 2)));
    const ux = (b.x - a.x) / lado, uy = (b.y - a.y) / lado;
    // normal para fora do retângulo (sentido horário em tela com y para baixo)
    const nx = uy, ny = -ux;
    for (let i = 0; i < arcos; i++) {
      const passo = lado / arcos;
      const cx = a.x + ux * passo * (i + 0.5), cy = a.y + uy * passo * (i + 0.5);
      for (let j = 0; j <= 6; j++) {
        const t = Math.PI * (j / 6);
        const ao = -Math.cos(t) * (passo / 2), fora = Math.sin(t) * (passo / 2) * 0.7;
        pontos.push(cx + ux * ao + nx * fora, cy + uy * ao + ny * fora);
      }
    }
  }
  return [traco(pontos, estilo, true)];
}

/** Seta com ponta em `b`. */
export function seta(a: Ponto, b: Ponto, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  const d = distancia(a, b);
  if (d === 0) return [];
  const ponta = Math.min(12, d / 3);
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  const base = { x: b.x - ux * ponta, y: b.y - uy * ponta };
  return [
    traco([a.x, a.y, b.x, b.y], estilo),
    traco([base.x - uy * ponta * 0.4, base.y + ux * ponta * 0.4, b.x, b.y, base.x + uy * ponta * 0.4, base.y - ux * ponta * 0.4], estilo),
  ];
}

/**
 * Cota alinhada entre `a` e `b`, deslocada `afastamento` pontos para o lado, com o valor pela escala calibrada.
 * Sem escala, a cota sai sem número ("sem escala"): o TRAÇO não inventa medida.
 */
export function cota(a: Ponto, b: Ponto, escala: Escala | null, afastamento = 12, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  const d = distancia(a, b);
  if (d === 0) return [];
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  const nx = -uy * afastamento, ny = ux * afastamento;
  const a2 = { x: a.x + nx, y: a.y + ny }, b2 = { x: b.x + nx, y: b.y + ny };
  const marca = 3;
  const valor = escala ? `${emMetros(d, escala).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m` : "sem escala";
  const angulo = Math.atan2(uy, ux);
  const leitura = angulo > Math.PI / 2 || angulo < -Math.PI / 2 ? angulo + Math.PI : angulo;
  const meio = { x: (a2.x + b2.x) / 2 - Math.sin(leitura) * -2, y: (a2.y + b2.y) / 2 - Math.cos(leitura) * 2 };
  return [
    traco([a.x, a.y, a2.x + nx * 0.2, a2.y + ny * 0.2], estilo),
    traco([b.x, b.y, b2.x + nx * 0.2, b2.y + ny * 0.2], estilo),
    traco([a2.x, a2.y, b2.x, b2.y], estilo),
    traco([a2.x - (ux + uy) * marca, a2.y - (uy - ux) * marca, a2.x + (ux + uy) * marca, a2.y + (uy - ux) * marca], estilo),
    traco([b2.x - (ux + uy) * marca, b2.y - (uy - ux) * marca, b2.x + (ux + uy) * marca, b2.y + (uy - ux) * marca], estilo),
    texto(meio, valor, Math.max(6, afastamento * 0.6), estilo, leitura),
  ];
}

/** Linha de eixo com o rótulo ("A", "1") num círculo na ponta `b`. */
export function eixo(a: Ponto, b: Ponto, rotulo: string, estilo = ESTILO_ANOTACAO): NovoObjeto[] {
  const d = distancia(a, b);
  if (d === 0) return [];
  const raio = 8;
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  const centro = { x: b.x + ux * raio, y: b.y + uy * raio };
  const circulo: number[] = [];
  for (let i = 0; i < 24; i++) circulo.push(centro.x + Math.cos((i / 24) * 2 * Math.PI) * raio, centro.y + Math.sin((i / 24) * 2 * Math.PI) * raio);
  return [
    traco([a.x, a.y, b.x, b.y], estilo),
    traco(circulo, estilo, true),
    texto({ x: centro.x - raio * 0.35 * rotulo.length, y: centro.y + raio * 0.4 }, rotulo, raio, estilo),
  ];
}
