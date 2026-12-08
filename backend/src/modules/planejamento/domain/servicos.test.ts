import assert from "node:assert/strict";
import { test } from "node:test";
import { RevisaoInvalida, pedidoDasFontes, revisar, type PedidoRevisavel } from "./pedido";
import {
  calcularServicos, lerPedidoDeCalculo, type Composicao, type ItemComposicao, type PedidoDeCalculo, type ServicoCalculado,
} from "./servicos";

const SEGREDO = "segredo-dos-testes-de-unidade-da-revisao";
const EMPRESA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATA_BASE = "2026-01-15";

/** O memorial do gabarito (docs/api/fixtures/gabarito-piso): galpão de 1.000 m² com piso de 0,10 m. */
const MEMORIAL = "Galpão de 1.000 m² em MT, piso de 0,10 m de espessura";
const gabarito = (dados: Record<string, unknown> = { tipologia: "Galpão", area: "1.000 m²", espessura: "0,10 m", uf: "MT" }) =>
  pedidoDasFontes([{ origem: { fonte: "pedido" }, texto: MEMORIAL, dados }], EMPRESA, SEGREDO);

const corrigir = (pedido: PedidoRevisavel, correcoes: Record<string, unknown>) => revisar(pedido, correcoes, undefined, EMPRESA, SEGREDO).pedido;

const item = (campos: Partial<ItemComposicao> & Pick<ItemComposicao, "tipo" | "codigo" | "unidade" | "coeficiente">): ItemComposicao => ({
  descricao: campos.codigo, especialidade: null, perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null, ...campos,
});

const composicao = (campos: Partial<Composicao> & Pick<Composicao, "codigo" | "unidade" | "itens">): Composicao => ({
  id: "00000000-0000-4000-8000-000000000001", versao: 1, descricao: campos.codigo, origem: "comum", vigente_desde: "2026-01-01", usa_custo: "filhos", ...campos,
});

/** A composição de teste do gabarito: 1 m³ de concreto e 0,5 h por m³, perda zero. */
const PISO = composicao({
  id: "00000000-0000-4000-8000-000000000011", versao: 3, codigo: "PISO-TESTE", descricao: "Concretagem de piso de teste", unidade: "m³", itens: [
    item({ tipo: "material", codigo: "CONCRETO-TESTE", descricao: "Concreto de teste", unidade: "m³", coeficiente: "1.0000", perda_pct: "0" }),
    item({ tipo: "mao_de_obra", codigo: "MO-TESTE", descricao: "Mão de obra de teste", unidade: "h", coeficiente: "0.5000", especialidade: "concreteiro" }),
  ],
});
const MOBILIZACAO = composicao({
  id: "00000000-0000-4000-8000-000000000012", codigo: "MOB-TESTE", descricao: "Mobilização de teste", unidade: "vb", usa_custo: "fechado", itens: [
    item({ tipo: "servico", codigo: "MOB-SERVICO", unidade: "vb", coeficiente: "1" }),
  ],
});

const mapa = (...lista: Composicao[]) => new Map(lista.map((c) => [c.codigo, c]));
const pedidoDe = (servicos: unknown[], data_base = DATA_BASE) => lerPedidoDeCalculo({ data_base, servicos });
const calcular = (pedido: PedidoRevisavel, entrada: PedidoDeCalculo, composicoes = mapa(PISO, MOBILIZACAO)) =>
  calcularServicos(pedido, entrada, composicoes, EMPRESA);
const servico = (resultado: ReturnType<typeof calcular>, codigo: string) => resultado.servicos.find((s) => s.codigo === codigo) as ServicoCalculado;
const quantidades = (s: ServicoCalculado) => s.insumos.map(({ codigo, unidade, quantidade }) => [codigo, unidade, quantidade]);
const tipos = (s: ServicoCalculado) => s.pendencias.map(({ tipo }) => tipo);

const PISO_E_MOBILIZACAO = [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }, { codigo: "MOB-TESTE", medicao: "verba" }];

test("gabarito: 1.000 m² × 0,10 m = 100 m³; 100 m³ de concreto e 50 h, com fórmula, parâmetros e origem", () => {
  const pedido = gabarito();
  const r = calcular(pedido, pedidoDe(PISO_E_MOBILIZACAO));
  const piso = servico(r, "PISO-TESTE");
  assert.deepEqual([piso.quantidade_calculada, piso.quantidade_adotada, piso.unidade], ["100.0000", "100.0000", "m³"]);
  assert.equal(piso.formula, "área do piso (m²) × espessura (m)");
  assert.equal(piso.conta, "1000 m² × 0.1 m = 100.0000 m³");
  assert.deepEqual(piso.parametros, [
    { campo: "area", valor: "1000", unidade: "m²", natureza: "declarado" },
    { campo: "espessura", valor: "0.1", unidade: "m", natureza: "declarado" },
  ]);
  assert.deepEqual(quantidades(piso), [["CONCRETO-TESTE", "m³", "100.0000"], ["MO-TESTE", "h", "50.0000"]]);
  assert.deepEqual(piso.horas_por_especialidade, [{ especialidade: "concreteiro", horas: "50.0000" }]);
  assert.deepEqual(piso.origem, {
    composicao_id: "00000000-0000-4000-8000-000000000011", codigo: "PISO-TESTE", descricao: "Concretagem de piso de teste", versao: 3, origem: "comum", unidade: "m³",
    vigente_desde: "2026-01-01", usa_custo: "filhos",
  });
  assert.equal(piso.custo_pela, "insumos");
  assert.deepEqual(piso.insumos[0].origens, [{
    composicao: "PISO-TESTE", composicao_versao: 3, coeficiente: "1", perda_pct: "0", perda_aplicada: true, quantidade: "100.0000",
  }]);
  assert.deepEqual(piso.pendencias, []);
  assert.deepEqual([r.revisao_id, r.data_base, r.afetados], [pedido.revisao_id, DATA_BASE, []]);
  assert.match(r.geracao_id, /^[0-9a-f]{64}$/);
});

test("dobrar a área com a mesma espessura dobra concreto e horas; a mobilização continua uma verba", () => {
  const antes = calcular(gabarito(), pedidoDe(PISO_E_MOBILIZACAO));
  const depois = calcular(corrigir(gabarito(), { area: { valor: "2000", unidade: "m²" } }), pedidoDe(PISO_E_MOBILIZACAO));
  assert.deepEqual(quantidades(servico(depois, "PISO-TESTE")), [["CONCRETO-TESTE", "m³", "200.0000"], ["MO-TESTE", "h", "100.0000"]]);
  assert.deepEqual(servico(depois, "PISO-TESTE").horas_por_especialidade, [{ especialidade: "concreteiro", horas: "100.0000" }]);
  for (const r of [antes, depois]) {
    const mobilizacao = servico(r, "MOB-TESTE");
    assert.deepEqual([mobilizacao.quantidade_calculada, mobilizacao.unidade, mobilizacao.parametros], ["1.0000", "vb", []]);
    assert.deepEqual(quantidades(mobilizacao), [["MOB-SERVICO", "vb", "1.0000"]]);
    assert.equal(mobilizacao.custo_pela, "composicao");
  }
});

test("perda: aplicada uma vez; com a perda inclusa no coeficiente, não é aplicada de novo", () => {
  const comPerda = composicao({
    codigo: "PISO-TESTE", unidade: "m³", itens: [
      item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m³", coeficiente: "1", perda_pct: "5" }),
      item({ tipo: "material", codigo: "ACO-TESTE", unidade: "kg", coeficiente: "10.5", perda_pct: "5", perda_inclusa_no_coeficiente: true }),
    ],
  });
  const piso = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(comPerda)), "PISO-TESTE");
  assert.deepEqual(quantidades(piso), [["CONCRETO-TESTE", "m³", "105.0000"], ["ACO-TESTE", "kg", "1050.0000"]]);
  assert.deepEqual(piso.insumos.map(({ origens }) => origens[0].perda_aplicada), [true, false]);
});

test("composição filha: `filhos` entra pelos itens e não soma a linha do serviço; `fechado` fica como serviço auxiliar", () => {
  const pai = composicao({
    codigo: "PISO-TESTE", unidade: "m³", itens: [
      item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m³", coeficiente: "1" }),
      item({ tipo: "servico", codigo: "ARMACAO", unidade: "kg", coeficiente: "10", composicao_filha_codigo: "ARMACAO" }),
      item({ tipo: "servico", codigo: "LANCAMENTO", unidade: "m³", coeficiente: "1", composicao_filha_codigo: "LANCAMENTO" }),
    ],
  });
  const armacao = composicao({
    codigo: "ARMACAO", unidade: "kg", itens: [
      item({ tipo: "material", codigo: "ACO-TESTE", unidade: "kg", coeficiente: "1" }),
      item({ tipo: "mao_de_obra", codigo: "MO-ARMADOR", unidade: "h", coeficiente: "0.01", especialidade: "armador" }),
      item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m3", coeficiente: "0.001" }),
    ],
  });
  const lancamento = composicao({
    codigo: "LANCAMENTO", unidade: "m³", usa_custo: "fechado", itens: [item({ tipo: "mao_de_obra", codigo: "MO-LANCADOR", unidade: "h", coeficiente: "2" })],
  });
  const piso = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(pai, armacao, lancamento)), "PISO-TESTE");
  assert.deepEqual(quantidades(piso), [
    ["CONCRETO-TESTE", "m³", "101.0000"],
    ["ACO-TESTE", "kg", "1000.0000"],
    ["MO-ARMADOR", "h", "10.0000"],
    ["LANCAMENTO", "m³", "100.0000"],
  ]);
  assert.deepEqual(piso.insumos[0].origens.map(({ composicao: c, quantidade }) => [c, quantidade]), [["PISO-TESTE", "100.0000"], ["ARMACAO", "1.0000"]]);
  assert.deepEqual(piso.horas_por_especialidade, [{ especialidade: "armador", horas: "10.0000" }], "as horas da filha fechada não entram duas vezes");
  assert.deepEqual(piso.pendencias, []);
});

test("ciclo de composições vira pendência localizada, sem laço infinito", () => {
  const a = composicao({ codigo: "PISO-TESTE", unidade: "m³", itens: [item({ tipo: "servico", codigo: "B", unidade: "m³", coeficiente: "1", composicao_filha_codigo: "B" })] });
  const b = composicao({ codigo: "B", unidade: "m³", itens: [
    item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m³", coeficiente: "1" }),
    item({ tipo: "servico", codigo: "A", unidade: "m³", coeficiente: "1", composicao_filha_codigo: "PISO-TESTE" }),
  ] });
  const piso = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(a, b)), "PISO-TESTE");
  assert.deepEqual(piso.pendencias, [{
    tipo: "ciclo", servico: "PISO-TESTE", composicao: "B", item: "A", campo: null, mensagem: "ciclo de composições: PISO-TESTE → B → PISO-TESTE",
  }]);
  assert.deepEqual(quantidades(piso), [["CONCRETO-TESTE", "m³", "100.0000"]]);
});

test("unidade incompatível entre medição e composição vira pendência; a quantidade medida fica, sem insumos", () => {
  const porArea = composicao({ codigo: "PISO-TESTE", unidade: "m²", itens: PISO.itens });
  const piso = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(porArea)), "PISO-TESTE");
  assert.deepEqual([piso.quantidade_calculada, piso.unidade, piso.insumos], ["100.0000", "m³", []]);
  assert.deepEqual(piso.pendencias.map(({ tipo, composicao: c }) => [tipo, c]), [["unidade_incompativel", "PISO-TESTE"]]);

  const maoDeObraEmDia = composicao({ codigo: "PISO-TESTE", unidade: "m³", itens: [item({ tipo: "mao_de_obra", codigo: "MO-TESTE", unidade: "dia", coeficiente: "1" })] });
  const outro = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(maoDeObraEmDia)), "PISO-TESTE");
  assert.deepEqual([tipos(outro), outro.pendencias[0].item, outro.horas_por_especialidade], [["unidade_incompativel"], "MO-TESTE", []]);
});

test("composição, filha ou coeficiente ausentes viram pendência, nunca zero", () => {
  const semComposicao = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa()), "PISO-TESTE");
  assert.deepEqual([semComposicao.origem, semComposicao.custo_pela, semComposicao.insumos, semComposicao.quantidade_calculada], [null, null, [], "100.0000"]);
  assert.deepEqual(semComposicao.pendencias.map(({ tipo, composicao: c }) => [tipo, c]), [["composicao_ausente", "PISO-TESTE"]]);

  const lacunas = composicao({
    codigo: "PISO-TESTE", unidade: "m³", itens: [
      item({ tipo: "material", codigo: "CONCRETO-TESTE", unidade: "m³", coeficiente: "" }),
      item({ tipo: "servico", codigo: "FILHA", unidade: "m³", coeficiente: "1", composicao_filha_codigo: "FILHA" }),
      item({ tipo: "mao_de_obra", codigo: "MO-TESTE", unidade: "h", coeficiente: "0.5" }),
    ],
  });
  const piso = servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[0]]), mapa(lacunas)), "PISO-TESTE");
  assert.deepEqual(piso.pendencias.map(({ tipo, composicao: c, item: i }) => [tipo, c, i]), [
    ["coeficiente_ausente", "PISO-TESTE", "CONCRETO-TESTE"], ["composicao_ausente", "FILHA", "FILHA"],
  ]);
  assert.deepEqual(quantidades(piso), [["MO-TESTE", "h", "50.0000"]], "só o item com coeficiente entra; nada vira zero");
});

test("medida ausente, em conflito ou só inferida vira pendência no campo; a verba não depende delas", () => {
  const semEspessura = gabarito({ tipologia: "Galpão", area: "1.000 m²" });
  const r = calcular(semEspessura, pedidoDe(PISO_E_MOBILIZACAO));
  const piso = servico(r, "PISO-TESTE");
  assert.deepEqual([piso.quantidade_calculada, piso.quantidade_adotada, piso.insumos], [null, null, []]);
  assert.deepEqual(piso.pendencias.map(({ tipo, campo }) => [tipo, campo]), [["medida_ausente", "espessura"]]);
  assert.equal(servico(r, "MOB-TESTE").quantidade_calculada, "1.0000");

  const conflito = pedidoDasFontes([
    { origem: { fonte: "pedido" }, texto: MEMORIAL, dados: { area: "1.000 m²", espessura: "0,10 m" } },
    { origem: { fonte: "anexo", anexo: 1, nome: "memorial.txt" }, texto: "piso de 0,12 m", dados: { espessura: "0,12 m" } },
  ], EMPRESA, SEGREDO);
  assert.deepEqual(tipos(servico(calcular(conflito, pedidoDe([PISO_E_MOBILIZACAO[0]])), "PISO-TESTE")), ["medida_em_conflito"]);

  const inferido = gabarito({ area: "1.000 m²", espessura: "0,15 m" });
  const comInferido = servico(calcular(inferido, pedidoDe([PISO_E_MOBILIZACAO[0]])), "PISO-TESTE");
  assert.deepEqual([tipos(comInferido), comInferido.parametros[1].natureza, comInferido.quantidade_calculada], [["medida_inferida"], "inferido", null]);
});

test("ajuste manual: a adotada vale, a calculada fica como alternativa; medida alterada pede conciliação", () => {
  const ajuste = { quantidade: "110", justificativa: "Sobre-espessura nas juntas" };
  const primeiro = servico(calcular(gabarito(), pedidoDe([{ ...PISO_E_MOBILIZACAO[0], ajuste_manual: ajuste }])), "PISO-TESTE");
  assert.deepEqual([primeiro.quantidade_calculada, primeiro.quantidade_adotada], ["100.0000", "110.0000"]);
  assert.deepEqual(primeiro.ajuste_manual, { quantidade: "110.0000", justificativa: "Sobre-espessura nas juntas" });
  assert.deepEqual(quantidades(primeiro), [["CONCRETO-TESTE", "m³", "110.0000"], ["MO-TESTE", "h", "55.0000"]]);
  assert.equal(primeiro.recalculo, null);

  const anterior = primeiro.chave_medicao;
  const soUf = calcular(corrigir(gabarito(), { uf: { valor: "GO" } }), pedidoDe([{ ...PISO_E_MOBILIZACAO[0], ajuste_manual: ajuste, chave_medicao_anterior: anterior }]));
  assert.deepEqual([servico(soUf, "PISO-TESTE").recalculo, tipos(servico(soUf, "PISO-TESTE")), soUf.afetados], ["inalterado", [], []]);

  const confirmada = calcular(corrigir(gabarito(), { espessura: { valor: "0,10", unidade: "m" } }),
    pedidoDe([{ ...PISO_E_MOBILIZACAO[0], chave_medicao_anterior: anterior }]));
  assert.equal(servico(confirmada, "PISO-TESTE").recalculo, "inalterado", "confirmar o mesmo valor não muda a medida");

  const novaEspessura = corrigir(gabarito(), { espessura: { valor: "0,12", unidade: "m" } });
  const r = calcular(novaEspessura, pedidoDe([
    { ...PISO_E_MOBILIZACAO[0], ajuste_manual: ajuste, chave_medicao_anterior: anterior },
    { ...PISO_E_MOBILIZACAO[1], chave_medicao_anterior: servico(calcular(gabarito(), pedidoDe([PISO_E_MOBILIZACAO[1]])), "MOB-TESTE").chave_medicao },
  ]));
  const piso = servico(r, "PISO-TESTE");
  assert.deepEqual([piso.recalculo, piso.quantidade_calculada, piso.quantidade_adotada], ["medida_alterada", "120.0000", "110.0000"]);
  assert.deepEqual(tipos(piso), ["conflito_ajuste_manual"]);
  assert.deepEqual([servico(r, "MOB-TESTE").recalculo, r.afetados], ["inalterado", ["PISO-TESTE"]]);

  const soManual = servico(calcular(gabarito(), pedidoDe([{ codigo: "PISO-TESTE", ajuste_manual: ajuste }])), "PISO-TESTE");
  assert.deepEqual([soManual.quantidade_calculada, soManual.quantidade_adotada, soManual.unidade, soManual.chave_medicao], [null, "110.0000", "m³", null]);
});

test("geracao_id: a mesma entrada repete o id; data-base, empresa ou serviço diferentes mudam", () => {
  const pedido = gabarito();
  const id = (entrada: PedidoDeCalculo, empresa = EMPRESA) => calcularServicos(pedido, entrada, mapa(PISO, MOBILIZACAO), empresa).geracao_id;
  const base = id(pedidoDe(PISO_E_MOBILIZACAO));
  assert.equal(id(pedidoDe(PISO_E_MOBILIZACAO)), base);
  assert.equal(id(pedidoDe([...PISO_E_MOBILIZACAO].reverse())), base, "a ordem dos serviços não muda a geração");
  assert.notEqual(id(pedidoDe(PISO_E_MOBILIZACAO, "2026-02-01")), base);
  assert.notEqual(id(pedidoDe(PISO_E_MOBILIZACAO), OUTRA), base);
  assert.notEqual(id(pedidoDe([PISO_E_MOBILIZACAO[0]])), base);
});

test("entrada: data, serviços e ajuste inválidos são recusados com o local", () => {
  const recusa = (bruto: { data_base: unknown; servicos: unknown }, loc: (string | number)[]) =>
    assert.throws(() => lerPedidoDeCalculo(bruto), (erro) => erro instanceof RevisaoInvalida && JSON.stringify(erro.loc) === JSON.stringify(loc));
  recusa({ data_base: "2026-02-30", servicos: PISO_E_MOBILIZACAO }, ["body", "data_base"]);
  recusa({ data_base: DATA_BASE, servicos: [] }, ["body", "servicos"]);
  recusa({ data_base: DATA_BASE, servicos: [{ codigo: "X" }] }, ["body", "servicos", 0]);
  recusa({ data_base: DATA_BASE, servicos: [{ codigo: "X", medicao: "volume" }] }, ["body", "servicos", 0, "medicao"]);
  recusa({ data_base: DATA_BASE, servicos: [PISO_E_MOBILIZACAO[0], PISO_E_MOBILIZACAO[0]] }, ["body", "servicos", 1, "codigo"]);
  recusa({ data_base: DATA_BASE, servicos: [{ codigo: "X", ajuste_manual: { quantidade: "-1", justificativa: "abc" } }] },
    ["body", "servicos", 0, "ajuste_manual", "quantidade"]);
  recusa({ data_base: DATA_BASE, servicos: [{ codigo: "X", ajuste_manual: { quantidade: "1" } }] }, ["body", "servicos", 0, "ajuste_manual", "justificativa"]);
});

test("entrada: código fora da regra das composições, fontes e SINAPI inválidos são recusados com o local", () => {
  const recusa = (bruto: Record<string, unknown>, loc: (string | number)[]) => assert.throws(
    () => lerPedidoDeCalculo({ data_base: DATA_BASE, servicos: PISO_E_MOBILIZACAO, ...bruto } as Parameters<typeof lerPedidoDeCalculo>[0]),
    (erro) => erro instanceof RevisaoInvalida && JSON.stringify(erro.loc) === JSON.stringify(loc),
  );
  for (const codigo of ["PISO TESTE", "PISO--TESTE", "-PISO", "PISO.", "piso/teste"]) {
    recusa({ servicos: [{ codigo, medicao: "verba" }] }, ["body", "servicos", 0, "codigo"]);
  }
  recusa({ fontes: [] }, ["body", "fontes"]);
  recusa({ fontes: ["tabela_propria", "cotacao"] }, ["body", "fontes", 1]);
  recusa({ fontes: ["fornecedor", "fornecedor"] }, ["body", "fontes"]);
  recusa({ fontes: ["sinapi"] }, ["body", "sinapi"]);
  recusa({ sinapi: { uf: "MT", regime: "desonerado" } }, ["body", "sinapi"]);
  recusa({ fontes: ["sinapi"], sinapi: { uf: "XX", regime: "desonerado" } }, ["body", "sinapi", "uf"]);
  recusa({ fontes: ["sinapi"], sinapi: { uf: "MT", regime: "onerado" } }, ["body", "sinapi", "regime"]);
  recusa({ fontes: ["sinapi"], sinapi: { uf: "MT", regime: "desonerado", mes: "2026-1" } }, ["body", "sinapi", "mes"]);
  recusa({ fontes: ["sinapi"], sinapi: { uf: "MT", regime: "desonerado", mes: "2026-02" } }, ["body", "sinapi", "mes"]);
});

test("entrada: códigos com ponto, hífen e sublinhado passam; fontes e SINAPI válidos são normalizados", () => {
  const lido = lerPedidoDeCalculo({
    data_base: DATA_BASE, servicos: [{ codigo: "PISO-TESTE.v2_a", medicao: "verba" }],
    fontes: ["sinapi", "tabela_propria"], sinapi: { uf: " mt ", regime: "nao_desonerado", mes: "2025-11" },
  });
  assert.deepEqual([lido.servicos[0].codigo, lido.fontes, lido.sinapi], [
    "PISO-TESTE.v2_a", ["sinapi", "tabela_propria"], { uf: "MT", regime: "nao_desonerado", mes: "2025-11" },
  ]);
  assert.deepEqual([pedidoDe(PISO_E_MOBILIZACAO).fontes, pedidoDe(PISO_E_MOBILIZACAO).sinapi], [null, null]);
});

test("composições sem permissão: cada serviço traz composicao_sem_permissao, sem composicao_ausente e sem insumos", () => {
  const r = calcularServicos(gabarito(), pedidoDe(PISO_E_MOBILIZACAO), new Map(), EMPRESA, true);
  assert.deepEqual(r.servicos.map((s) => [s.codigo, tipos(s), s.insumos.length, s.origem]), [
    ["PISO-TESTE", ["composicao_sem_permissao"], 0, null], ["MOB-TESTE", ["composicao_sem_permissao"], 0, null],
  ]);
  assert.equal(servico(r, "PISO-TESTE").quantidade_adotada, "100.0000");
});
