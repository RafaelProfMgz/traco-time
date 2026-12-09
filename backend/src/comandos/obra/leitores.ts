import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { basename } from "node:path";
import { descobrirDelimitador, ErroCsv, lerCsv } from "./csv";
import { ErroDeUso } from "./erros";
import { EXT_PLANILHA, extensaoMinuscula } from "./arquivos";
import { type Linha, type Valor } from "./planilha";
import { LeituraTruncada, type LeitorDeDocumento } from "./processamento";
import { ESPACO_CLASSE, cortar, linhasDoTexto, strip, sufixo, tamanho } from "./texto";
import { lerDecimal } from "./decimal";
import { arvore, descendentes, type No } from "./xml";
import { Zip } from "./zip";

export const PAGINAS_MAX = 500;
export const BLOCO = 4000; // caracteres por parte nos formatos sem página
export const TEXTO_MAX = 2_000_000; // por documento
export const ABA_MAX = 120;
export const LINHAS_TABELA_MAX = 20000;

export const LIDOS = new Set([".pdf", ".docx", ".doc", ".txt", ".md", ".csv", ".xls", ".dxf", ".dwg", ".html", ".htm"]);
export const COM_CAMPOS = new Set(["pdf", "docx", "doc", "txt", "md", "html"]);

const VERSOES_DWG: Record<string, string> = {
  AC1015: "AutoCAD 2000", AC1018: "AutoCAD 2004", AC1021: "AutoCAD 2007",
  AC1024: "AutoCAD 2010", AC1027: "AutoCAD 2013", AC1032: "AutoCAD 2018",
};

export type Tabela = readonly [nome: string, linhas: Linha[]];

export interface Leitura {
  metodo: string;
  partes: [pagina: number | null, texto: string][];
  tabelas: Tabela[];
  paginas: number | null;
  metadados: Record<string, string>;
  /** Planilha de verdade (CSV): guarda as linhas das abas sem itens. */
  tabelasBrutas: boolean;
}

export class FormatoNaoSuportado extends Error {}

function nova(metodo: string): Leitura {
  return { metodo, partes: [], tabelas: [], paginas: null, metadados: {}, tabelasBrutas: false };
}

export function limpar(texto: string): string {
  const semNulo = texto.replaceAll("\0", "").replaceAll("\r", "\n");
  const colapsado = semNulo.replace(/[ \t\f\v]+/g, " ");
  return strip(colapsado.replace(new RegExp(`\\n${ESPACO_CLASSE}*\\n+`, "g"), "\n\n"));
}

/** Corta o texto em partes de ~BLOCO caracteres, sem quebrar parágrafo quando dá. */
export function blocos(texto: string): [number | null, string][] {
  const partes: [number | null, string][] = [];
  let atual = "";
  let tamanhoAtual = 0;
  for (const paragrafo of cortar(limpar(texto), TEXTO_MAX).split("\n")) {
    const n = tamanho(paragrafo);
    if (atual && tamanhoAtual + n > BLOCO) {
      partes.push([null, strip(atual)]);
      atual = "";
      tamanhoAtual = 0;
    }
    atual += `${paragrafo}\n`;
    tamanhoAtual += n + 1;
  }
  if (strip(atual)) partes.push([null, strip(atual)]);
  return partes;
}

const NUMERO_BR = /^\s*(?:R\$\s*)?(-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:,\d+)?)\s*$/;

/** Texto de célula em formato brasileiro (`1.234,56`, `R$ 10,00`) vira decimal; o resto fica. */
export function celulaBr(valor: string | null): Valor {
  if (valor === null) return null;
  const texto = strip(valor);
  if (!texto) return null;
  const m = NUMERO_BR.exec(texto);
  if (!m) return texto;
  const limpo = (m[1] as string).replaceAll(".", "").replace(",", ".");
  return lerDecimal(limpo) ? { tipo: "decimal", texto: limpo } : texto;
}

export function linhasDeTabela(linhas: readonly (readonly string[])[]): Linha[] {
  const saida: Linha[] = [];
  linhas.slice(0, LINHAS_TABELA_MAX).forEach((linha, i) => {
    if (linha.some((c) => c !== "")) saida.push([i + 1, linha.map(celulaBr)]);
  });
  return saida;
}

function decodificar(dados: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(dados);
  } catch {
    // segue para cp1252
  }
  if (dados.some((b) => [0x81, 0x8d, 0x8f, 0x90, 0x9d].includes(b))) return dados.toString("latin1");
  return new TextDecoder("windows-1252").decode(dados);
}

function primeirosBytes(caminho: string, n: number): Buffer {
  const fd = openSync(caminho, "r");
  try {
    const dados = Buffer.alloc(n);
    const lidos = readSync(fd, dados, 0, n, 0);
    return dados.subarray(0, lidos);
  } finally {
    closeSync(fd);
  }
}

function lerTextoSimples(caminho: string): Leitura {
  const ext = extensaoMinuscula(caminho).slice(1);
  const leitura = nova(ext);
  const texto = decodificar(primeirosBytes(caminho, TEXTO_MAX));
  leitura.partes = blocos(texto);
  if (ext === "csv" || (ext === "txt" && texto.includes("\t"))) {
    let delimitador: string;
    try {
      delimitador = descobrirDelimitador(cortar(texto, 5000));
    } catch (erro) {
      if (!(erro instanceof ErroCsv)) throw erro;
      delimitador = ext === "txt" ? "\t" : ";";
    }
    const tabela = linhasDeTabela(lerCsv(texto, delimitador));
    if (tabela.length) {
      const nome = basename(caminho);
      leitura.tabelas.push([cortar(nome.slice(0, nome.length - sufixo(nome).length), ABA_MAX), tabela]);
      leitura.tabelasBrutas = true;
    }
  }
  return leitura;
}

function textoDe(no: No): string {
  return [...descendentes(no, "t")].map((t) => t.texto).join("");
}

function lerDocx(caminho: string): Leitura {
  const leitura = nova("docx");
  const zip = new Zip(readFileSync(caminho));
  const corpo = [...descendentes(arvore(zip.ler("word/document.xml").toString("utf8")), "body")][0];
  if (zip.tem("docProps/core.xml")) {
    for (const el of arvore(zip.ler("docProps/core.xml").toString("utf8")).filhos) {
      if (el.texto && ["title", "creator", "lastModifiedBy", "created", "modified"].includes(el.nome)) {
        leitura.metadados[el.nome] = cortar(el.texto, 300);
      }
    }
  }
  const linhasTexto: string[] = [];
  let nTabela = 0;
  for (const el of corpo?.filhos ?? []) {
    if (el.nome === "p") {
      const t = strip(textoDe(el));
      if (t) linhasTexto.push(t);
    } else if (el.nome === "tbl") {
      nTabela++;
      const linhas = [...descendentes(el, "tr")].map((tr) =>
        tr.filhos.filter((c) => c.nome === "tc").map((c) => strip(textoDe(c))));
      linhasTexto.push(...linhas.map((l) => l.filter(Boolean).join(" | ")));
      const tabela = linhasDeTabela(linhas);
      if (tabela.length) leitura.tabelas.push([`tabela ${nTabela}`, tabela]);
    }
  }
  leitura.partes = blocos(linhasTexto.join("\n"));
  return leitura;
}

function lerDoc(caminho: string): Leitura {
  const leitura = nova("doc");
  const r = spawnSync("catdoc", ["-w", "-d", "utf-8", caminho], { timeout: 120_000, maxBuffer: 512 * 1024 * 1024 });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    leitura.metadados.aviso = "catdoc não instalado";
    return leitura;
  }
  if (r.error) throw r.error;
  leitura.partes = blocos(r.stdout.toString("utf8").replaceAll("\ufffd", ""));
  return leitura;
}

const CODIGOS_MTEXT = /\\[A-Za-z][^;\\]*;|\\[PpNn~]|[{}]/g;

/** Textos das entidades TEXT, MTEXT, ATTRIB e ATTDEF (códigos de grupo 1 e 3). */
function lerDxf(caminho: string): Leitura {
  const leitura = nova("dxf");
  const linhas = linhasDoTexto(decodificar(readFileSync(caminho)));
  const textos: string[] = [];
  let entidade: string | null = null;
  for (let i = 0; i < linhas.length - 1; i += 2) {
    const codigo = strip(linhas[i] as string);
    const valor = linhas[i + 1] as string;
    if (codigo === "0") entidade = strip(valor);
    else if (entidade !== null && ["TEXT", "MTEXT", "ATTRIB", "ATTDEF"].includes(entidade) && (codigo === "1" || codigo === "3")) {
      const t = strip(valor.replace(CODIGOS_MTEXT, " "));
      if (t) textos.push(t);
    }
  }
  leitura.partes = blocos(textos.join("\n"));
  return leitura;
}

/** Só metadados: o conteúdo do DWG é comprimido e exige conversor externo. */
function lerDwg(caminho: string): Leitura {
  const leitura = nova("dwg");
  const dados = primeirosBytes(caminho, 6 + 4 * 1024 * 1024);
  const inicio = dados.subarray(0, 6).toString("latin1").replace(/[^\x00-\x7f]/g, "");
  leitura.metadados.versao_dwg = inicio;
  const formato = VERSOES_DWG[inicio];
  if (formato) leitura.metadados.formato = formato;
  const m = /<ProductInformation name ="([^"]{1,80})"/.exec(dados.subarray(6).toString("latin1"));
  if (m) leitura.metadados.aplicativo = (m[1] as string).replace(/[^\x00-\x7f]/g, "");
  leitura.metadados.texto = "não lido: DWG exige conversor (LibreDWG/ODA)";
  return leitura;
}

const ENTIDADES_HTML: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const LATIN1 =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
LATIN1.split(" ").forEach((nome, i) => {
  ENTIDADES_HTML[nome] = String.fromCharCode(160 + i);
});

function desescaparHtml(texto: string): string {
  return texto.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);?/g, (todo, ref: string) => {
    if (ref.startsWith("#")) {
      const codigo = ref[1]?.toLowerCase() === "x" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      return codigo > 0 && codigo <= 0x10ffff && !(codigo >= 0xd800 && codigo <= 0xdfff) ? String.fromCodePoint(codigo) : "\ufffd";
    }
    return ENTIDADES_HTML[ref] ?? todo;
  });
}

const QUEBRAS_HTML = new Set(["p", "br", "tr", "div", "li", "h1", "h2", "h3", "td"]);

function lerHtml(caminho: string): Leitura {
  const html = decodificar(primeirosBytes(caminho, TEXTO_MAX));
  const partes: string[] = [];
  const marcas = /<!--[\s\S]*?-->|<![^>]*>|<\?[^>]*>|<(\/?)([A-Za-z][^\s/>]*)[^>]*?(\/?)>|([^<]+|<)/g;
  let ignorar = 0;
  for (let m = marcas.exec(html); m; m = marcas.exec(html)) {
    const [todo, fecha, nomeBruto, vazio, texto] = m;
    if (texto !== undefined) {
      if (!ignorar) partes.push(desescaparHtml(texto));
      continue;
    }
    if (!nomeBruto || todo.startsWith("<!") || todo.startsWith("<?")) continue;
    const nome = nomeBruto.toLowerCase();
    if (nome === "script" || nome === "style") {
      if (fecha) ignorar = Math.max(0, ignorar - 1);
      else if (!vazio) {
        const fim = new RegExp(`</${nome}\\s*>`, "i");
        const resto = html.slice(marcas.lastIndex);
        const f = fim.exec(resto);
        marcas.lastIndex += f ? f.index + f[0].length : resto.length;
      }
    } else if (!fecha && QUEBRAS_HTML.has(nome)) partes.push("\n");
  }
  const leitura = nova("html");
  leitura.partes = blocos(partes.join(""));
  return leitura;
}

export interface Leitores {
  processamento: LeitorDeDocumento;
}

/**
 * PDF vai ao serviço de processamento: página de cada trecho, metadados e tabelas de itens como o legado. Conteúdo cortado
 * por limite do serviço é erro explícito do arquivo; nada é gravado, para não parecer que o PDF foi lido inteiro.
 */
async function lerPdf(caminho: string, leitores: Leitores): Promise<Leitura> {
  const lido = await leitores.processamento.documento(".pdf", readFileSync(caminho));
  if (lido.truncado) {
    throw new LeituraTruncada("o serviço de processamento cortou o conteúdo por limite de páginas, linhas ou caracteres; nada foi gravado");
  }
  const leitura = nova("pdf");
  leitura.paginas = lido.paginas;
  leitura.metadados = lido.metadados;
  leitura.partes = lido.partes.map((p): [number | null, string] => [p.pagina, p.texto]);
  for (const tabela of lido.tabelas) {
    const linhas = tabela.linhas.map((l): Linha => [l.linha, l.celulas.map(celulaBr)]);
    if (linhas.length) leitura.tabelas.push([tabela.rotulo, linhas]);
  }
  return leitura;
}

/** Lê o arquivo conforme a extensão. PDF vai ao serviço privado de processamento; os demais formatos são lidos aqui. */
export async function ler(caminho: string, leitores: Leitores): Promise<Leitura> {
  const ext = extensaoMinuscula(caminho);
  if (EXT_PLANILHA.has(ext)) throw new ErroDeUso("planilhas são lidas pelo importar-obra");
  switch (ext) {
    case ".pdf":
      return lerPdf(caminho, leitores);
    case ".docx":
      return lerDocx(caminho);
    case ".doc":
      return lerDoc(caminho);
    case ".txt":
    case ".md":
    case ".csv":
      return lerTextoSimples(caminho);
    case ".dxf":
      return lerDxf(caminho);
    case ".dwg":
      return lerDwg(caminho);
    case ".html":
    case ".htm":
      return lerHtml(caminho);
    default:
      throw new FormatoNaoSuportado(`extensão ${ext} sem leitor`);
  }
}
