import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { totalDoRascunho, type ItemNovo } from "../src/modules/acervo/domain/orcamento";
import { aplicarBdi, calcularQuantitativo } from "../src/modules/planejamento/domain/calculos";

const PASTA = "../docs/api/fixtures/gabarito-piso";
const ler = (arquivo: string) => readFileSync(`${PASTA}/${arquivo}`, "utf8");

interface ItemFixture {
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
}

const gabarito = JSON.parse(ler("gabarito-piso.json"));
const empresas = JSON.parse(ler("empresas-piloto.json"));
const { esperado } = gabarito;
const preco = (insumo: string): string =>
  gabarito.precos.itens.find((item: { insumo: string }) => item.insumo === insumo).valor;

const item = ({ descricao, unidade, quantidade, custo_unitario }: ItemFixture): ItemNovo => ({
  descricao, unidade, quantidade, custo_unitario,
  estatistica_quantidade: "media", estatistica_custo: null, ajustado: false, n_obras: 0, origens: [],
});

const linhasDoGabarito = (precoDaHora: string | null) => [
  item({ descricao: "Concreto de teste", unidade: "m³", quantidade: esperado.concreto_m3, custo_unitario: preco("insumo-concreto-teste") }),
  item({ descricao: "Mão de obra de teste", unidade: "h", quantidade: esperado.mao_de_obra_h, custo_unitario: precoDaHora }),
];

test("gabarito: volume do serviço pelas dimensões de teste do piso", () => {
  const { medicao } = gabarito.servico;
  const { comprimento_m, largura_m } = medicao.dimensoes_de_teste;
  const area = calcularQuantitativo({ tipo: "area", comprimento: comprimento_m, largura: largura_m });
  assert.equal(area.quantidade, medicao.area_m2);
  const volume = calcularQuantitativo({ tipo: "volume", comprimento: comprimento_m, largura: largura_m, altura: medicao.espessura_m });
  assert.equal(volume.quantidade, esperado.quantidade_servico_m3);
  assert.equal(volume.unidade, "m³");
});

test("gabarito: volume do serviço pela regra área do piso × espessura", { todo: "E3 · regra de medição por serviço" });

test("gabarito: composição dá 100 m³ de concreto e 50 h de mão de obra", { todo: "E3 · composição por unidade de serviço" });

test("gabarito: custo direto de concreto e mão de obra", () => {
  const [concreto, maoDeObra] = linhasDoGabarito(preco("insumo-mao-de-obra-teste"));
  assert.equal(totalDoRascunho([concreto], true), esperado.custo_concreto);
  assert.equal(totalDoRascunho([maoDeObra], true), esperado.custo_mao_de_obra);
  assert.equal(totalDoRascunho([concreto, maoDeObra], true), esperado.custo_direto);
});

test("gabarito: BDI só com lucro de 10%, aplicado uma vez", () => {
  const resultado = aplicarBdi({ custo_direto: esperado.custo_direto, ...gabarito.bdi_pct });
  assert.equal(resultado.custo_direto, esperado.custo_direto);
  assert.equal(resultado.bdi_pct, esperado.bdi_aplicado_pct);
  assert.equal(resultado.preco_venda, esperado.preco_final);
});

test("gabarito sem preço da hora: subtotal conhecido só do concreto", () => {
  const caso = gabarito.caso_sem_preco_da_hora;
  assert.deepEqual(caso.precos_ausentes, ["insumo-mao-de-obra-teste"]);
  const linhas = linhasDoGabarito(null);
  assert.equal(linhas[1].quantidade, caso.esperado.mao_de_obra_h);
  assert.equal(totalDoRascunho(linhas, true), caso.esperado.subtotal_conhecido);
});

test("gabarito sem preço da hora: 1 pendência e total completo null", { todo: "E4 · preço ausente vira pendência; E5 · cobertura no orçamento" });

for (const caso of gabarito.cobertura_b3.casos) {
  test(`B3 ${caso.id}: valor decimal disponível`, () => {
    assert.equal(caso.itens.length, caso.esperado.itens_total);
    assert.equal(totalDoRascunho(caso.itens.map(item), caso.pode_ver_precos), caso.esperado.valor);
  });
}

test("B3: situação, rótulo e contagem de pendências em todos os canais", { todo: "B3 · regra de rótulo e cobertura (seguem para E5)" });

test("memorial: texto, PDF e CSV trazem os mesmos dados", () => {
  const texto = ler("memorial.txt").split("\n").filter((linha) => linha.trim());
  const pdf = readFileSync(`${PASTA}/memorial.pdf`).toString("latin1");
  const linhasPdf = [...pdf.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(([, linha]) => linha.replace(/\\(.)/g, "$1"));
  assert.deepEqual(linhasPdf, texto, "rode gerar_memorial_pdf.py depois de mudar memorial.txt");

  const csv = Object.fromEntries(ler("memorial.csv").trim().split("\n").slice(1).map((linha) => {
    const [campo, valor, unidade] = linha.split(",");
    return [campo, { valor, unidade }];
  }));
  assert.deepEqual(csv, {
    tipologia: { valor: "Galpão", unidade: "" },
    area: { valor: "1000", unidade: "m²" },
    uf: { valor: "MT", unidade: "" },
    espessura_piso: { valor: "0.10", unidade: "m" },
  });
  assert.ok(texto.includes("Galpão de 1.000 m² em MT"));
  assert.ok(texto.includes("Piso de concreto com espessura de 0,10 m"));
});

test("memorial: os três formatos produzem as mesmas medidas confirmadas", { todo: "E1 · pedido revisável com medidas e origem" });

test("empresas: A e B com acervos privados disjuntos, C vazia, obra-modelo visível a todas", () => {
  const porId = Object.fromEntries(empresas.empresas.map((e: { id_fixture: string }) => [e.id_fixture, e]));
  const obras = (id: string): string[] => porId[id].obras.map((o: { id_fixture: string }) => o.id_fixture);
  assert.deepEqual(Object.keys(porId).sort(), ["empresa-a", "empresa-b", "empresa-c"]);
  assert.ok(obras("empresa-a").length > 0 && obras("empresa-b").length > 0);
  assert.deepEqual(obras("empresa-c"), []);
  assert.equal(obras("empresa-a").filter((id) => obras("empresa-b").includes(id)).length, 0);
  const areasA = porId["empresa-a"].obras.map((o: { area_m2: string }) => o.area_m2).sort();
  assert.deepEqual(areasA, ["1000.0000", "200.0000"]);

  const modelos = empresas.catalogo_comum.obras_modelo.map((m: { id_fixture: string }) => m.id_fixture);
  for (const [id, visivel] of Object.entries(empresas.visibilidade_esperada) as [string, { obras_privadas: string[]; obras_modelo: string[] }][]) {
    assert.deepEqual(visivel.obras_privadas, obras(id));
    assert.deepEqual(visivel.obras_modelo, modelos);
  }
});

test("empresas: nenhuma abre, encontra ou exporta obra privada da outra", { todo: "E2 · acervo privado e catálogo comum isolados" });
