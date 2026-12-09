import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { Zip } from "../obra/zip";
import { MAX_COLUNAS, type Celula, type Linha } from "./celulas";

export const LINHAS_VAZIAS_MAX = 500;

export class FormatoNaoSuportado extends Error {
  constructor(extensao: string) {
    super(`${extensao} não é lido pelo NestJS: converta o arquivo para .xlsx`);
    this.name = "FormatoNaoSuportado";
  }
}

function converter(valor: unknown): Celula {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "string" || typeof valor === "number" || typeof valor === "boolean") return valor;
  if (valor instanceof Date) return valor;
  if (typeof valor !== "object") return null;
  const objeto = valor as Record<string, unknown>;
  if (Array.isArray(objeto.richText)) {
    return (objeto.richText as { text?: string }[]).map((parte) => parte.text ?? "").join("");
  }
  if (typeof objeto.error === "string") return objeto.error;
  if ("formula" in objeto || "sharedFormula" in objeto) return converter(objeto.result); // valor calculado, não a fórmula
  if ("text" in objeto) return converter(objeto.text);
  return null;
}

function vazia(valor: Celula): boolean {
  return valor === null || valor === "";
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desescapar = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTIDADES[e] as string);

/**
 * Valor em cache das fórmulas numéricas, lido direto do XML: a ExcelJS descarta o resultado quando ele é 0
 * (`<f>…</f><v>0</v>` vira célula sem `result`). Só é consultado para fórmulas sem resultado. Aba -> endereço -> número.
 */
export function cacheDeFormulas(dados: Buffer): Map<string, Map<string, number>> {
  const zip = new Zip(dados);
  const livro = zip.ler("xl/workbook.xml").toString("utf8");
  const rels = zip.ler("xl/_rels/workbook.xml.rels").toString("utf8");
  const alvos = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const alvo = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && alvo) alvos.set(id, alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo}`);
  }
  const abas = new Map<string, Map<string, number>>();
  for (const m of livro.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const id = /\br:id="([^"]+)"/.exec(m[0])?.[1];
    const caminho = id ? alvos.get(id) : undefined;
    if (nome === undefined || !caminho || !zip.tem(caminho)) continue;
    const valores = new Map<string, number>();
    const xml = zip.ler(caminho).toString("utf8");
    // Célula autofechada (`<c r="D17"/>`) não tem corpo: sem tratá-la à parte, o corpo da célula seguinte iria para ela.
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atributos = c[1] as string;
      const corpo = c[2];
      if (corpo === undefined) continue;
      if (!corpo.includes("<f") || /\bt="(s|str|inlineStr|e|b)"/.test(atributos)) continue;
      const endereco = /\br="([A-Z]+\d+)"/.exec(atributos)?.[1];
      const v = /<v>([^<]*)<\/v>/.exec(corpo)?.[1];
      const numero = v === undefined || v.trim() === "" ? NaN : Number(v);
      if (endereco && Number.isFinite(numero)) valores.set(endereco, numero);
    }
    abas.set(desescapar(nome), valores);
  }
  return abas;
}

function semResultado(valor: unknown): boolean {
  return typeof valor === "object" && valor !== null && ("formula" in valor || "sharedFormula" in valor) && !("result" in valor && (valor as { result?: unknown }).result !== undefined);
}

/** Todas as abas com as linhas não vazias, lendo os valores calculados (cache das fórmulas). */
export async function lerAbas(caminho: string, extensao: string): Promise<Map<string, Linha[]>> {
  if (extensao === ".xlsb") throw new FormatoNaoSuportado(extensao);
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.readFile(caminho);
  const abas = new Map<string, Linha[]>();
  let cache: Map<string, Map<string, number>> | undefined; // lido só se aparecer fórmula sem resultado
  for (const aba of livro.worksheets) {
    const linhas: Linha[] = [];
    let vazias = 0;
    let ultima = 0;
    let parar = false;
    aba.eachRow({ includeEmpty: false }, (linha, n) => {
      if (parar) return;
      vazias += n - ultima - 1; // linhas ausentes entre a anterior e esta contam como vazias
      ultima = n;
      if (vazias >= LINHAS_VAZIAS_MAX) {
        parar = true;
        return;
      }
      const valores: Celula[] = [];
      linha.eachCell({ includeEmpty: false }, (celula, coluna) => {
        if (coluna > MAX_COLUNAS) return;
        while (valores.length < coluna - 1) valores.push(null);
        // Célula mesclada que não é a de origem fica vazia, como na planilha.
        if (celula.type === ExcelJS.ValueType.Merge) {
          valores[coluna - 1] = null;
        } else if (semResultado(celula.value)) {
          cache ??= cacheDeFormulas(readFileSync(caminho));
          valores[coluna - 1] = cache.get(aba.name)?.get(celula.address) ?? null;
        } else {
          valores[coluna - 1] = converter(celula.value);
        }
      });
      if (valores.some((valor) => !vazia(valor))) {
        linhas.push({ n, valores });
        vazias = 0;
      } else {
        vazias += 1;
        if (vazias >= LINHAS_VAZIAS_MAX) parar = true;
      }
    });
    abas.set(aba.name, linhas);
  }
  return abas;
}
