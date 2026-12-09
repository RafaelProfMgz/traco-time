import assert from "node:assert/strict";
import { test } from "node:test";
import { LayoutInesperado } from "./erros";
import { decimalDe, interpretar, type Pedido } from "./layout";
import type { LinhaSinapi } from "./leitura";
import { abasFicticias, type AbasFicticias, type LinhaFicticia } from "./planilha-ficticia";

const MT: Pedido = { uf: "MT", mes: "2026-08", regime: "nao_desonerado" };
const CABECALHO = 9;

function emMemoria(abas: AbasFicticias): Map<string, LinhaSinapi[]> {
  return new Map(Object.entries(abas).map(([nome, linhas]) => [nome, linhas.map((linha, i) => ({
    n: i + 1,
    celulas: linha.map((v) => (v !== null && typeof v === "object" && !(v instanceof Date)
      ? { valor: v.result, formula: v.formula }
      : { valor: v, formula: null })),
  }))]));
}

function trocarColunas(linhas: LinhaFicticia[], a: number, b: number) {
  for (const linha of linhas) {
    while (linha.length <= Math.max(a, b)) linha.push(null);
    [linha[a], linha[b]] = [linha[b] as LinhaFicticia[number], linha[a] as LinhaFicticia[number]];
  }
}

const abortaCom = (abas: AbasFicticias, trecho: RegExp, pedido: Pedido = MT) =>
  assert.throws(() => interpretar(emMemoria(abas), pedido), (erro) => {
    assert.ok(erro instanceof LayoutInesperado, String(erro));
    assert.match(erro.message, trecho);
    return true;
  });

test("lê insumos, composições e itens da UF; preço vazio fica null e o código sai sem zeros à esquerda", () => {
  const p = interpretar(emMemoria(abasFicticias()), MT);
  assert.deepEqual(p.insumos.map((i) => [i.codigo, i.preco, i.unidade, i.origemPreco, i.linha]), [
    ["1001", "100.5", "M3", "C", 11], ["1002", null, "KG", "CR", 12], ["1003", "25", "H", "C", 13],
  ]);
  assert.equal(p.insumos[2]?.classificacao, "MÃO DE OBRA");
});

test("composição: código vem da fórmula HYPERLINK/MATCH (valor em cache 0), custo e %AS da UF, situação do Analítico", () => {
  const p = interpretar(emMemoria(abasFicticias()), MT);
  assert.deepEqual(p.composicoes.map((c) => [c.codigo, c.custo, c.percentualAs, c.situacao, c.grupo]), [
    ["5001", "480.3", "0", "COM PREÇO", "ARGAMASSAS"], ["5002", "40.12", "0.5", "COM PREÇO", "PISOS"],
  ]);
  const sp = interpretar(emMemoria(abasFicticias()), { ...MT, uf: "SP" });
  assert.deepEqual(sp.composicoes.map((c) => [c.custo, c.percentualAs]), [["510.1", "0.012"], [null, null]]);
  assert.equal(sp.insumos[2]?.preco, "0.00000012345");
});

test("composição com composição filha: itens na ordem, tipo e coeficiente vazio como null", () => {
  const p = interpretar(emMemoria(abasFicticias()), MT);
  assert.deepEqual(p.itens.map((i) => [i.composicao, i.ordem, i.tipo, i.codigo, i.coeficiente]), [
    ["5001", 1, "insumo", "1001", "1.05"],
    ["5001", 2, "insumo", "1002", "320.5"],
    ["5001", 3, "insumo", "1003", null],
    ["5002", 1, "composicao", "5001", "0.0315"],
    ["5002", 2, "insumo", "1003", "0.00000125"],
  ]);
});

test("o regime escolhe as abas: desonerado lê ICD e CCD", () => {
  const p = interpretar(emMemoria(abasFicticias()), { ...MT, regime: "desonerado" });
  assert.equal(p.insumos[0]?.preco, decimalDe(100.5 * 0.9));
  assert.equal(p.composicoes[0]?.custo, decimalDe(480.3 * 0.9));
});

test("coluna trocada aborta: descrição e unidade invertidas nos insumos", () => {
  const abas = abasFicticias();
  trocarColunas(abas.ISD as LinhaFicticia[], 2, 3);
  abortaCom(abas, /aba ISD, linha 10, coluna C: esperado título "descricao…", encontrado "Unidade"/);
});

test("coluna trocada aborta: custo e %AS invertidos nas composições", () => {
  const abas = abasFicticias();
  const coluna = 4 + 2 * 12;
  trocarColunas(abas.CSD as LinhaFicticia[], coluna, coluna + 1);
  abortaCom(abas, /aba CSD: (coluna da UF MT não encontrada|colunas .* deveriam ser "Custo" e "%AS")/);
});

test("coluna trocada aborta: tipo e código do item invertidos no Analítico", () => {
  const abas = abasFicticias();
  trocarColunas(abas["Analítico"] as LinhaFicticia[], 2, 3);
  abortaCom(abas, /aba Analítico, linha 10, coluna C: esperado título "tipo…"/);
});

test("sem a UF no cabeçalho, sem a aba ou com mês diferente aborta", () => {
  const semUf = abasFicticias();
  const cab = (semUf.ISD as LinhaFicticia[])[CABECALHO] as LinhaFicticia;
  cab[cab.indexOf("MT")] = "XX";
  abortaCom(semUf, /aba ISD: coluna da UF MT não encontrada/);

  const semAba = abasFicticias();
  delete semAba["Analítico"];
  abortaCom(semAba, /aba Analítico não encontrada/);

  abortaCom(abasFicticias("07/2026"), /aba ISD: a planilha é do mês 2026-07, não de 2026-08/);
});

test("preço com texto, código inválido ou item sem insumo na aba aborta; nada é presumido", () => {
  const texto = abasFicticias();
  const linha = (texto.ISD as LinhaFicticia[])[CABECALHO + 1] as LinhaFicticia;
  linha[5 + 12] = "R$ 10,00";
  abortaCom(texto, /aba ISD, linha 11, coluna R: esperado número ou vazio/);

  const codigo = abasFicticias();
  ((codigo.ISD as LinhaFicticia[])[CABECALHO + 1] as LinhaFicticia)[1] = "10A";
  abortaCom(codigo, /aba ISD, linha 11, coluna B: código inválido/);

  const semDescricao = abasFicticias();
  const item = (semDescricao["Analítico"] as LinhaFicticia[])[CABECALHO + 2] as LinhaFicticia;
  item[3] = 9999;
  item[4] = null;
  abortaCom(semDescricao, /aba Analítico, linha 12, coluna E: insumo 9999 sem descrição/);

  const filha = abasFicticias();
  ((filha["Analítico"] as LinhaFicticia[])[CABECALHO + 6] as LinhaFicticia)[3] = 7777;
  abortaCom(filha, /composições filhas fora da aba CSD: 7777/);
});

test("insumo criado sem preço (só no Analítico) entra com descrição e unidade do Analítico e preço null", () => {
  const abas = abasFicticias();
  const item = (abas["Analítico"] as LinhaFicticia[])[CABECALHO + 2] as LinhaFicticia;
  item[3] = 9999;
  const p = interpretar(emMemoria(abas), MT);
  const novo = p.insumos.find((i) => i.codigo === "9999");
  assert.deepEqual(novo, {
    codigo: "9999", descricao: item[4], unidade: item[5], classificacao: null, origemPreco: null, preco: null, linha: CABECALHO + 3,
  });
  assert.ok(p.itens.some((i) => i.tipo === "insumo" && i.codigo === "9999"));
});

test("decimal exato, sem notação científica", () => {
  assert.equal(decimalDe(12.34), "12.34");
  assert.equal(decimalDe(1.2345e-7), "0.00000012345");
  assert.equal(decimalDe(1e21), "1000000000000000000000");
  assert.equal(decimalDe(0), "0");
});
