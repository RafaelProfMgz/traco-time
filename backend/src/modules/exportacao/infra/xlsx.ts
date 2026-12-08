import ExcelJS from "exceljs";
import { ABA_IMPORTACAO, CABECALHO, type Linha } from "../domain/exportacao";
import { ABA_REVISAO } from "../domain/planilha-revisao";

const LARGURAS_REVISAO = [24, 40, 12, 16, 16, 16, 12, 12, 48, 24];

/** Planilha da revisão numa aba, toda em texto (decimais com a escala gravada, nada vira fórmula ou data). */
export async function gerarXlsxDaRevisao(linhas: readonly Linha[]): Promise<Buffer> {
  const livro = new ExcelJS.Workbook();
  const aba = livro.addWorksheet(ABA_REVISAO);
  aba.columns = LARGURAS_REVISAO.map((width, i) => ({ key: `c${i}`, width, style: { numFmt: "@" } }));
  for (const linha of linhas) aba.addRow(linha.map((valor) => valor));
  return Buffer.from(await livro.xlsx.writeBuffer());
}

const LARGURAS = [16, 10, 30, 36, 10, 24, 20, 40];

/** Toda célula é texto: o valor mantém a escala do campo e nada vira fórmula ou data. */
export async function gerarXlsx(linhas: readonly Linha[]): Promise<Buffer> {
  const livro = new ExcelJS.Workbook();
  const aba = livro.addWorksheet(ABA_IMPORTACAO, { views: [{ state: "frozen", ySplit: 1 }] });
  aba.columns = CABECALHO.map((header, i) => ({ header, key: `c${i}`, width: LARGURAS[i], style: { numFmt: "@" } }));
  aba.getRow(1).font = { bold: true };
  for (const linha of linhas) aba.addRow(linha.map((valor) => valor));
  aba.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: CABECALHO.length } };
  return Buffer.from(await livro.xlsx.writeBuffer());
}
