import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Extraido, extrair, type Registro } from "./extracao";
import { lerAbas } from "./leitura";
import { gerarPlanilhasFicticias } from "./planilha-ficticia";

let pasta = "";
let gestao: Extraido;
let cop: Extraido;

before(async () => {
  pasta = await mkdtemp(join(tmpdir(), "planilhas-"));
  const [a, b] = await gerarPlanilhasFicticias(pasta);
  gestao = extrair(await lerAbas(a as string, ".xlsx"));
  cop = extrair(await lerAbas(b as string, ".xlsx"));
});

after(async () => {
  await rm(pasta, { recursive: true, force: true });
});

const tabela = (ext: Extraido, nome: string): Registro[] => ext.registros.get(nome) ?? [];

test("toda linha guarda a origem (aba e linha) e abas sem cabeçalho conhecido ficam só no formato bruto", () => {
  for (const registros of gestao.registros.values()) {
    for (const r of registros) {
      assert.ok(r.aba.length > 0 && r.linha > 0);
    }
  }
  assert.deepEqual(gestao.abasIgnoradas, ["Anotações"]);
  assert.deepEqual(cop.abasIgnoradas, ["Cronograma"]);
  const brutas = tabela(gestao, "planilha_linha").filter((r) => r.aba === "Anotações");
  assert.deepEqual(brutas.map((r) => [r.linha, r.campos.valores]), [[1, ["Livre"]], [2, ["linha a", 1, true]], [4, ["linha b", "2024-01-01"]]]);
});

test("controle de propostas: lacuna fica null, nada é presumido", () => {
  const linhas = tabela(gestao, "controle_proposta");
  assert.deepEqual(linhas.map((r) => r.linha), [4, 5, 6, 8]); // a linha sem ano não entra
  const [a, b, c, d] = linhas.map((r) => r.campos) as Record<string, unknown>[];
  assert.equal(a?.ano, 2024);
  assert.equal(a?.inicio, "2024-02-10");
  assert.equal(a?.venda, "1500000.5");
  assert.equal(b?.ano, 2024); // 24 -> 2024
  assert.equal(b?.uf, null); // "Goiás" não é sigla
  assert.equal(b?.venda, null); // "n/d" não é número
  assert.equal(b?.custo_direto, "800000"); // valor calculado da fórmula
  assert.equal(b?.percentual_margem, "0.15"); // "0,15" em texto
  assert.equal(c?.venda, null); // acima do limite das colunas
  assert.equal(c?.obra_codigo, "9X");
  assert.equal(d?.percentual_margem, null); // "-" é sem dado
  assert.equal(d?.observacao, null); // booleano não é texto
  assert.deepEqual(a?.extras, { "Coluna Livre": "livre 1" });
  assert.equal(c?.extras, null);
  assert.deepEqual(linhas.map((r) => r.obra), [["901", null], ["902", null], ["9X", null], null]);
});

test("obras só nascem de abas com status, e o centro de custo é deduplicado pelo código na gravação", () => {
  assert.deepEqual([...gestao.obrasComStatus.entries()], [
    ["901", ["901 - SPE Alfa Armazém", "em_andamento", "Armazém"]],
    ["902", ["902 - SPE Beta Silo", "concluida", "Silo"]],
    ["903", ["903 - SPE Gama", "concluida", null]],
  ]);
  const custos = tabela(gestao, "custo_centro_obra");
  assert.equal(custos.length, 5);
  assert.equal(custos[0]?.campos.realizado, "42000.25");
  assert.equal(custos[1]?.campos.realizado, "60000"); // fórmula: valor calculado
  assert.equal(custos[3]?.campos.orcado, null); // "#REF!"
  assert.equal(custos[3]?.campos.realizado, null); // "abc"
  assert.equal(tabela(gestao, "centro_custo").length, 4);
});

test("insumos ignoram cabeçalho repetido, subcabeçalho de seção e linha de total", () => {
  const materiais = tabela(gestao, "custo_insumo_referencia").filter((r) => r.aba === "Materiais");
  assert.equal(materiais.length, 40);
  assert.equal(materiais[4]?.campos.custo_orcado, "312.5"); // 5 * 1,25 * 5 * 10, valor calculado
  assert.equal(materiais[4]?.campos.tipo, null);
  assert.equal(tabela(gestao, "custo_insumo_referencia").filter((r) => r.aba === "Mão de Obra")[1]?.campos.tipo, null);
});

test("indicadores: um registro por célula, com grupo da célula mesclada e valor ou texto", () => {
  const indicadores = tabela(gestao, "obra_indicador").filter((r) => r.aba === "Histórico Geral");
  const porColuna = (linha: number) => indicadores.filter((r) => r.linha === linha).map((r) => [r.campos.coluna, r.campos.grupo, r.campos.valor, r.campos.valor_texto]);
  assert.deepEqual(porColuna(3), [
    [2, null, null, "Em andamento"],
    [3, null, null, "Armazém graneleiro"],
    [4, "ESTACAS", "120.5", null],
    [5, "ESTACAS", "10", null],
    [6, "CONCRETO", "33.5", null],
    [7, "CONCRETO", null, "primeira"],
  ]);
  // "—" é sem dado; data vira texto ISO
  assert.deepEqual(porColuna(4).slice(2), [[4, "ESTACAS", "80", null], [6, "CONCRETO", null, "2023-01-05"], [7, "CONCRETO", null, "segunda"]]);
});

test("COP: a obra do documento liga quantitativos, orçamento e Sienge", () => {
  assert.equal(cop.obraDoDocumento, "901");
  assert.equal(tabela(cop, "quantitativo_servico").length, 2);
  const orcamento = tabela(cop, "orcamento_planilha_item");
  assert.equal(orcamento.length, 8);
  assert.ok(orcamento.every((r) => r.doDocumento === true));
  const memorial = orcamento.find((r) => r.aba === "Orçamento" && r.linha === 3)?.campos;
  assert.equal(memorial?.memorial_texto, "texto do memorial");
  assert.equal(memorial?.memorial_unidade, null); // "Unid" é cabeçalho do memorial
  const sienge = orcamento.find((r) => r.aba === "Custo Sienge" && r.linha === 3)?.campos;
  assert.equal(sienge?.custo_total, "5500.55");
  assert.equal(sienge?.item, "01.01");
});

test("COP: GC vira descrição de centro de custo e Custo Det. vira custo por centro, com a obra do cabeçalho", () => {
  const ext = extrair(new Map([
    ["GC", [
      { n: 1, valores: [null, "CONFERÊNCIA POR CENTRO DE CUSTO", null, null, "DESCRIÇÃO", "CENTRO DE CUSTO", "ESPECIFICAÇÃO"] },
      { n: 2, valores: [null, null, "Valor total do contrato:", 100, "Alimentação", 102, "Alimentação"] },
    ]],
    ["Custo Det.", [
      { n: 2, valores: [null, 901, "OBRA FICTÍCIA"] },
      { n: 3, valores: [null, "Valor Total do Contrato:", 100] },
      { n: 11, valores: [null, "Centro de custo", "Descrição", null, "Valor orçado", null, "Comprometido", "Saldo", null, "Projetado", null, "Comprometido"] },
      { n: 13, valores: [null, 102, "Alimentação", null, 1000.5, null, 250, 750.5, null, 900, null, 999] },
      { n: 14, valores: [null, 104, "Controle tecnológico", null, null, null, 0] },
      { n: 15, valores: [null, null, "Total"] },
    ]],
  ]));
  const gc = tabela(ext, "centro_custo_descricao");
  assert.deepEqual(gc.map((r) => [r.campos.descricao, r.campos.centro_custo_codigo]), [["Alimentação", "102"]]);
  assert.equal(ext.obraDoDocumento, "901");
  const custos = tabela(ext, "custo_centro_obra");
  assert.equal(custos.length, 2);
  assert.deepEqual(custos[0]?.obra, ["901", "901 - OBRA FICTÍCIA"]);
  assert.equal(custos[0]?.campos.orcado, "1000.5");
  assert.equal(custos[0]?.campos.comprometido, "250"); // o primeiro "Comprometido", não o da comparação
  assert.equal(custos[1]?.campos.orcado, null); // vazio fica null, nunca zero
  assert.equal(custos[1]?.campos.comprometido, "0");
  assert.deepEqual(tabela(ext, "centro_custo").map((r) => r.campos.codigo), ["102", "104"]);
});

test("COP: Custo Det. sem a obra no cabeçalho não grava custo (nada presumido)", () => {
  const ext = extrair(new Map([["Custo Det.", [
    { n: 11, valores: [null, "Centro de custo", "Descrição", null, "Valor orçado", null, "Comprometido"] },
    { n: 13, valores: [null, 102, "Alimentação", null, 10, null, 5] },
  ]]]));
  assert.equal(tabela(ext, "custo_centro_obra").length, 0);
});
