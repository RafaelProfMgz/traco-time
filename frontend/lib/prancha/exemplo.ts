/**
 * Gera uma prancha em PDF totalmente fictícia (galpão 20 × 10 m na escala 1:100), escrita à mão em operadores PDF.
 * Serve para os testes da prancha editável sem nenhum documento real no repositório.
 */

/** 1 m na escala 1:100 = 10 mm no papel = 28,3465 pt. */
export const PT_POR_METRO = 72 / 25.4 * 10;
export const LARGURA_A3 = 1190.55;
export const ALTURA_A3 = 841.89;
/** Canto inferior esquerdo do galpão no espaço do PDF (y para cima). */
export const ORIGEM = { x: 150, y: 250 };

export type OpcoesPrancha = {
  /** Linhas extras de hachura, para testar desempenho com pranchas pesadas. */
  hachuras?: number;
};

export function pranchaFicticia({ hachuras = 0 }: OpcoesPrancha = {}): Uint8Array {
  const m = PT_POR_METRO;
  const { x, y } = ORIGEM;
  const c: string[] = [];
  // Contorno do galpão (preto, 0,7 pt) como retângulo
  c.push("0 0 0 RG 0.7 w", `${x} ${y} ${20 * m} ${10 * m} re S`);
  // Parede interna (vermelha) dividindo o escritório, desenhada em 3 trechos colineares (vira 1 trecho)
  c.push("0.8 0 0 RG 0.5 w", `${x + 5 * m} ${y} m ${x + 5 * m} ${y + 3 * m} l ${x + 5 * m} ${y + 6 * m} l ${x + 5 * m} ${y + 10 * m} l S`);
  // Pilares 0,3 × 0,3 m preenchidos nos cantos e no meio, com transformação (q cm Q) para testar a matriz
  const pilares = [[0, 0], [10, 0], [20, 0], [0, 10], [10, 10], [20, 10]];
  c.push("0.2 0.2 0.2 rg");
  for (const [px, py] of pilares) {
    c.push("q", `1 0 0 1 ${x + px * m - 0.15 * m} ${y + py * m - 0.15 * m} cm`, `0 0 ${0.3 * m} ${0.3 * m} re f`, "Q");
  }
  // Porta com arco de abertura (curva de Bézier), azul
  c.push("0 0 0.8 RG 0.35 w", `${x + 8 * m} ${y} m ${x + 8 * m} ${y + 0.9 * m} l S`);
  c.push(`${x + 8 * m} ${y + 0.9 * m} m ${x + 8.5 * m} ${y + 0.9 * m} ${x + 8.9 * m} ${y + 0.5 * m} ${x + 8.9 * m} ${y} c S`);
  // Fundo branco preenchido (máscara): deve ser ignorado
  c.push("1 1 1 rg", `${x + 30} ${y + 30} 20 20 re f`);
  // Hachuras opcionais (cinza fino) dentro do galpão
  if (hachuras > 0) {
    c.push("0.6 0.6 0.6 RG 0.1 w");
    for (let i = 0; i < hachuras; i++) {
      const t = (i % 2000) / 2000, faixa = Math.floor(i / 2000);
      const hx = x + 6 * m + t * 13 * m, hy = y + 0.5 * m + (faixa % 90) * 0.1 * m;
      c.push(`${hx.toFixed(2)} ${hy.toFixed(2)} m ${(hx + 3).toFixed(2)} ${(hy + 2).toFixed(2)} l S`);
    }
  }
  // Textos: rótulos dos pilares, título e escala
  c.push("BT /F1 9 Tf");
  pilares.forEach(([px, py], i) => c.push(`1 0 0 1 ${x + px * m + 6} ${y + py * m + 6} Tm (P${i + 1}) Tj`));
  c.push(`1 0 0 1 ${x} ${y - 40} Tm (GALPAO FICTICIO - PLANTA BAIXA) Tj`, `1 0 0 1 ${x} ${y - 55} Tm (ESCALA 1:100) Tj`);
  // Texto invisível (modo 3), como o AutoCAD exporta por cima do texto SHX já desenhado em traços
  c.push(`3 Tr 1 0 0 1 ${x + 2 * m} ${y + 5 * m} Tm (SALA TECNICA) Tj 0 Tr`, "ET");

  const conteudo = c.join("\n");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${LARGURA_A3} ${ALTURA_A3}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const posicoes: number[] = [];
  objetos.forEach((o, i) => {
    posicoes.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Ponto do galpão (em metros, origem no canto inferior esquerdo) nas coordenadas da prancha (pt, y para baixo). */
export function naTela(mx: number, my: number) {
  return { x: ORIGEM.x + mx * PT_POR_METRO, y: ALTURA_A3 - (ORIGEM.y + my * PT_POR_METRO) };
}
