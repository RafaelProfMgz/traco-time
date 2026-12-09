import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { Zip } from "../obra/zip";
import { cacheDeFormulas, lerAbas } from "./leitura";

test("fórmula com resultado 0 em cache é lida como 0, não como vazia (a ExcelJS descarta o 0)", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "leitura-zero-"));
  try {
    const caminho = join(pasta, "zero.xlsx");
    const livro = new ExcelJS.Workbook();
    const aba = livro.addWorksheet("Custo Det.");
    aba.getCell("A1").value = "Centro";
    aba.getCell("B1").value = { formula: "1-1", result: 0 };
    aba.getCell("C1").value = { formula: "2+3", result: 5 };
    aba.getCell("D1").value = { formula: "NA()" }; // sem valor em cache: continua vazia
    await livro.xlsx.writeFile(caminho);
    const xml = new Zip(await readFile(caminho)).ler("xl/worksheets/sheet1.xml").toString("utf8");
    assert.match(xml, /<c r="B1"[^>]*><f>1-1<\/f><v>0<\/v><\/c>/); // o arquivo tem o 0 em cache
    const linhas = (await lerAbas(caminho, ".xlsx")).get("Custo Det.");
    assert.deepEqual(linhas?.[0]?.valores, ["Centro", 0, 5, null]);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});

test("cacheDeFormulas: célula autofechada antes da fórmula não herda o valor da vizinha", () => {
  const arquivos: Record<string, string> = {
    "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="17"><c r="D17" s="1"/><c r="E17" s="2"><f>SUM(X1)</f><v>0</v></c>'
      + '<c r="F17" t="str"><f>"x"</f><v>x</v></c><c r="G17"><f>1+1</f><v>2</v></c><c r="H17"><f>NA()</f></c></row></sheetData></worksheet>',
  };
  const cache = cacheDeFormulas(zipSemCompressao(arquivos)).get("A & B");
  assert.deepEqual([...(cache ?? new Map()).entries()], [["E17", 0], ["G17", 2]]);
});

/** ZIP mínimo (método "stored") para o teste, sem dependência nova. */
function zipSemCompressao(arquivos: Record<string, string>): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let deslocamento = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const dados = Buffer.from(conteudo, "utf8");
    const nomeB = Buffer.from(nome, "utf8");
    const crc = crc32(dados);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dados.length, 18); local.writeUInt32LE(dados.length, 22); local.writeUInt16LE(nomeB.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dados.length, 20); central.writeUInt32LE(dados.length, 24); central.writeUInt16LE(nomeB.length, 28);
    central.writeUInt32LE(deslocamento, 42);
    locais.push(local, nomeB, dados);
    centrais.push(central, nomeB);
    deslocamento += local.length + nomeB.length + dados.length;
  }
  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(arquivos).length, 8); fim.writeUInt16LE(Object.keys(arquivos).length, 10);
  fim.writeUInt32LE(diretorio.length, 12); fim.writeUInt32LE(deslocamento, 16);
  return Buffer.concat([...locais, diretorio, fim]);
}

function crc32(dados: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of dados) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
