import { elementoPorId } from "./biblioteca";
import { quantidades, type Documento } from "./documento";

const hex = (cor: number) => `#${cor.toString(16).padStart(6, "0")}`;
const escaparXml = (t: string) => t.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const fixo = (n: number) => Number(n.toFixed(2));
const pares = (p: ArrayLike<number>) => {
  const saida: string[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) saida.push(`${fixo(p[i])},${fixo(p[i + 1])}`);
  return saida;
};

/** Prancha editada em SVG, no tamanho da página. Objetos apagados ficam de fora. */
export function paraSvg(doc: Documento): string {
  const partes: string[] = [];
  for (const o of doc.objetos) {
    if (o.apagado) continue;
    if (o.tipo === "texto") {
      if (o.oculto) continue; // o desenho do texto já está nos traços
      const graus = fixo((o.angulo * 180) / Math.PI);
      partes.push(
        `<text x="${fixo(o.x)}" y="${fixo(o.y)}" font-size="${fixo(o.tamanho)}" fill="${hex(o.estilo.cor)}"${graus ? ` transform="rotate(${graus} ${fixo(o.x)} ${fixo(o.y)})"` : ""}>${escaparXml(o.texto)}</text>`,
      );
      continue;
    }
    const cor = hex(o.estilo.cor);
    const preenchimento = o.preenchido ? cor : "none";
    const contorno = o.preenchido && !o.estilo.espessura ? "none" : cor;
    if (o.furos?.length) {
      const d = [o.pontos, ...o.furos].map((p) => `M${pares(p).join("L")}Z`).join("");
      partes.push(`<path d="${d}" fill-rule="evenodd" fill="${preenchimento}" stroke="${contorno}" stroke-width="${fixo(Math.max(o.estilo.espessura, 0.25))}"/>`);
      continue;
    }
    const pts = pares(o.pontos);
    partes.push(`<${o.fechado ? "polygon" : "polyline"} points="${pts.join(" ")}" fill="${preenchimento}" stroke="${contorno}" stroke-width="${fixo(Math.max(o.estilo.espessura, 0.25))}"/>`);
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fixo(doc.largura)} ${fixo(doc.altura)}" width="${fixo(doc.largura)}pt" height="${fixo(doc.altura)}pt">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    ...partes,
    "</svg>",
  ].join("\n");
}

const celulaCsv = (v: string | number | null) => {
  if (v === null) return "não identificado";
  const t = typeof v === "number" ? v.toLocaleString("pt-BR", { maximumFractionDigits: 4, useGrouping: false }) : v;
  return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** Medições em CSV (separador ;), uma linha por quantidade, com a origem completa em cada linha. */
export function medicoesParaCsv(doc: Documento): string {
  const cabecalho = [
    "medicao", "elemento", "quantidade", "valor", "unidade", "formula", "status", "autoria",
    "arquivo", "pagina", "escala_m_por_ponto", "cota_de_referencia_m", "pontos", "criada_em",
  ];
  const linhas = [cabecalho.join(";")];
  for (const m of doc.medicoes) {
    const { base, derivados } = quantidades(m, doc.escala);
    const elemento = elementoPorId(m.elemento)?.nome ?? "Medição livre";
    const comum = (quantidade: string, valor: number | null, unidade: string, formula: string) => [
      m.id, elemento, quantidade, valor, unidade, formula, m.status, m.autoria,
      doc.arquivo.nome, doc.pagina, doc.escala?.metrosPorUnidade ?? null, doc.escala?.referencia.metros ?? null,
      m.pontos.map((p) => fixo(p)).join(" "), m.criadaEm,
    ];
    linhas.push(comum(m.tipo, base.valor, base.unidade, "medido na prancha").map(celulaCsv).join(";"));
    for (const d of derivados) {
      const parametros = d.derivado.parametros.map((p) => `${p}=${m.parametros[p] ?? "?"}`).join(", ");
      linhas.push(comum(d.derivado.nome, d.valor, d.derivado.unidade, `${d.derivado.formula} (${parametros})`).map(celulaCsv).join(";"));
    }
  }
  return linhas.join("\n") + "\n";
}
