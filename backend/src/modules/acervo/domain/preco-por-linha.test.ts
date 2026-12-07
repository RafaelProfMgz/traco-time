import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decimaisIguais } from "./decimal";
import { normalizarTexto } from "./preco";
import {
  fontesDaPolitica, resolverLinha, semValores, type CandidatoDePreco, type ConsultaSinapi, type ItemAnalitico,
} from "./preco-por-linha";

const DATA_BASE = "2026-01-31";

const propria = (campos: Partial<CandidatoDePreco>): CandidatoDePreco => ({
  fonte: "tabela_propria", preco_id: "1", codigo: null, descricao_normalizada: "cimento cp-ii", unidade: "saco",
  preco_unitario: "32.5000", vigente_desde: "2026-01-01", tabela_id: "lote-1", fornecedor_id: null, fornecedor: null, ...campos,
});
const doFornecedor = (campos: Partial<CandidatoDePreco>): CandidatoDePreco => ({
  fonte: "fornecedor", preco_id: "pf-1", codigo: "CIM-01", descricao_normalizada: "cimento cp-ii", unidade: "saco",
  preco_unitario: "30.0000", vigente_desde: "2026-01-01", tabela_id: null, fornecedor_id: "f-1", fornecedor: "Fornecedor Um", ...campos,
});
const cimento = { codigo: "CIM-01", descricao: "Cimento CP-II", unidade: "saco" };

test("duas vigências: vale a última até a data-base", () => {
  const linha = resolverLinha(cimento, [
    propria({ preco_id: "1", vigente_desde: "2025-06-01", preco_unitario: "28.0000" }),
    propria({ preco_id: "2", vigente_desde: "2026-01-10", preco_unitario: "32.5000" }),
  ], {}, DATA_BASE);
  assert.equal(linha.situacao, "precificado");
  assert.deepEqual([linha.preco_id, linha.preco_unitario, linha.vigente_desde, linha.fonte, linha.moeda],
    ["2", "32.5000", "2026-01-10", "tabela_propria", "BRL"]);
  assert.equal(linha.motivo, "descricao_unidade");
  assert.equal(linha.tabela_id, "lote-1");
});

test("preço futuro não entra: só ele vira pendência, com a próxima vigência", () => {
  const candidatos = [propria({ preco_id: "1", vigente_desde: "2025-06-01" }), propria({ preco_id: "2", vigente_desde: "2026-02-01" })];
  assert.equal(resolverLinha(cimento, candidatos, {}, DATA_BASE).preco_id, "1");
  const futuro = resolverLinha(cimento, [candidatos[1]], { fontes: ["tabela_propria"] }, DATA_BASE);
  assert.equal(futuro.situacao, "pendente");
  assert.equal(futuro.motivo, "so_vigencia_futura");
  assert.equal(futuro.preco_unitario, null);
  assert.match(futuro.detalhe, /2026-02-01/);
});

test("vigência igual à data-base é elegível", () => {
  assert.equal(resolverLinha(cimento, [propria({ vigente_desde: DATA_BASE })], {}, DATA_BASE).situacao, "precificado");
});

test("unidade divergente não casa nem é convertida", () => {
  const linha = resolverLinha({ ...cimento, unidade: "kg" }, [propria({}), doFornecedor({})], {}, DATA_BASE);
  assert.equal(linha.situacao, "pendente");
  assert.equal(linha.motivo, "unidade_divergente");
  assert.equal(linha.preco_unitario, null);
  assert.equal(linha.avisos.length, 2);
});

test("unidade compara sem maiúsculas, pontos e com m³ igual a m3", () => {
  const linha = resolverLinha({ descricao: "Concreto", unidade: "M3" }, [propria({ descricao_normalizada: "concreto", unidade: "m³" })],
    {}, DATA_BASE);
  assert.equal(linha.situacao, "precificado");
  assert.equal(linha.unidade, "m³");
});

test("zero confirmado é preço válido", () => {
  const linha = resolverLinha(cimento, [propria({ preco_unitario: "0.0000" })], {}, DATA_BASE);
  assert.equal(linha.situacao, "precificado");
  assert.equal(linha.preco_unitario, "0.0000");
});

test("item sem preço fica null com motivo, nunca zero", () => {
  const linha = resolverLinha({ descricao: "Telha", unidade: "m²" }, [propria({}), doFornecedor({})], {}, DATA_BASE);
  assert.deepEqual([linha.situacao, linha.motivo, linha.preco_unitario, linha.moeda, linha.fonte], ["pendente", "sem_preco", null, null, null]);
});

test("preço sem vigência não é escolhido", () => {
  const linha = resolverLinha(cimento, [propria({ vigente_desde: null })], { fontes: ["tabela_propria"] }, DATA_BASE);
  assert.equal(linha.motivo, "sem_vigencia");
  assert.equal(linha.preco_unitario, null);
});

test("empate na mesma vigência vai para revisão e não cai na fonte seguinte", () => {
  const linha = resolverLinha(cimento, [
    propria({ preco_id: "1", preco_unitario: "32.5000" }), propria({ preco_id: "2", preco_unitario: "33.0000" }), doFornecedor({}),
  ], {}, DATA_BASE);
  assert.equal(linha.situacao, "revisao");
  assert.equal(linha.motivo, "empate");
  assert.equal(linha.preco_unitario, null);
  assert.deepEqual(linha.empatados.map((c) => c.preco_id), ["1", "2"]);
});

test("dois fornecedores sem prioridade empatam; com prioridade vale o preferido", () => {
  const candidatos = [
    doFornecedor({ preco_id: "pf-1", fornecedor_id: "f-1", preco_unitario: "30.0000" }),
    doFornecedor({ preco_id: "pf-2", fornecedor_id: "f-2", fornecedor: "Fornecedor Dois", preco_unitario: "29.0000" }),
  ];
  const semOrdem = resolverLinha(cimento, candidatos, {}, DATA_BASE);
  assert.equal(semOrdem.situacao, "revisao");
  assert.deepEqual(semOrdem.empatados.map((c) => c.fornecedor_id), ["f-1", "f-2"]);

  const preferido = resolverLinha(cimento, candidatos, { fornecedores: ["f-2", "f-1"] }, DATA_BASE);
  assert.deepEqual([preferido.situacao, preferido.motivo, preferido.fornecedor_id, preferido.preco_unitario],
    ["precificado", "codigo_unidade", "f-2", "29.0000"]);

  const preferidoSoFuturo = resolverLinha(cimento, [
    candidatos[0], { ...candidatos[1], vigente_desde: "2026-03-01" },
  ], { fornecedores: ["f-2", "f-1"] }, DATA_BASE);
  assert.equal(preferidoSoFuturo.fornecedor_id, "f-1");

  const soHabilitado = resolverLinha(cimento, candidatos, { fornecedores: ["f-1"] }, DATA_BASE);
  assert.equal(soHabilitado.fornecedor_id, "f-1");
});

test("ordem padrão: tabela própria antes do fornecedor; a ordem é configurável", () => {
  const candidatos = [propria({}), doFornecedor({})];
  assert.equal(resolverLinha(cimento, candidatos, {}, DATA_BASE).fonte, "tabela_propria");
  assert.equal(resolverLinha(cimento, candidatos, { fontes: ["fornecedor", "tabela_propria"] }, DATA_BASE).fonte, "fornecedor");
  const soPropriaFutura = resolverLinha(cimento, [propria({ vigente_desde: "2027-01-01" }), doFornecedor({})], {}, DATA_BASE);
  assert.equal(soPropriaFutura.fonte, "fornecedor");
  assert.equal(soPropriaFutura.avisos.length, 1);
  assert.match(soPropriaFutura.avisos[0], /^tabela própria: só há preço com vigência posterior/);
});

test("código casa antes da descrição; código conhecido em outra unidade não cai para a descrição", () => {
  const porCodigo = resolverLinha({ codigo: "CIM-01", descricao: "Outro nome", unidade: "saco" },
    [doFornecedor({ descricao_normalizada: "cimento" })], {}, DATA_BASE);
  assert.equal(porCodigo.motivo, "codigo_unidade");
  const codigoOutraUnidade = resolverLinha({ codigo: "CIM-01", descricao: "Cimento CP-II", unidade: "saco" }, [
    doFornecedor({ preco_id: "pf-kg", unidade: "kg" }),
    doFornecedor({ preco_id: "pf-desc", codigo: "CIM-02", unidade: "saco" }),
  ], { fontes: ["fornecedor"] }, DATA_BASE);
  assert.equal(codigoOutraUnidade.motivo, "unidade_divergente");
  const codigoDesconhecido = resolverLinha({ codigo: "XX-99", descricao: "Cimento CP-II", unidade: "saco" },
    [doFornecedor({})], {}, DATA_BASE);
  assert.equal(codigoDesconhecido.motivo, "descricao_unidade");
});

test("linha sem código e descrição ou sem unidade fica pendente", () => {
  assert.equal(resolverLinha({ codigo: " ", descricao: null, unidade: "un" }, [], {}, DATA_BASE).motivo, "linha_sem_identificacao");
  assert.equal(resolverLinha({ descricao: "Cimento", unidade: " " }, [], {}, DATA_BASE).motivo, "linha_sem_unidade");
});

test("semValores omite o preço e mantém fonte, vigência e motivo", () => {
  const linha = semValores(resolverLinha(cimento, [propria({})], {}, DATA_BASE));
  assert.deepEqual([linha.situacao, linha.preco_unitario, linha.fonte, linha.vigente_desde], ["precificado", null, "tabela_propria", "2026-01-01"]);
  const empate = semValores(resolverLinha(cimento, [propria({ preco_id: "1" }), propria({ preco_id: "2" })], {}, DATA_BASE));
  assert.deepEqual(empate.empatados.map((c) => c.preco_unitario), [null, null]);
});

test("política: fonte desconhecida ou repetida é erro do chamador", () => {
  assert.throws(() => fontesDaPolitica({ fontes: ["cotacao" as never] }), RangeError);
  assert.throws(() => fontesDaPolitica({ fontes: ["fornecedor", "fornecedor"] }), RangeError);
  assert.deepEqual(fontesDaPolitica({}), ["tabela_propria", "fornecedor"]);
});

test("gabarito do piso: concreto R$ 300,00/m³ e mão de obra R$ 40,00/h na data-base", () => {
  const gabarito = JSON.parse(readFileSync("../docs/api/fixtures/gabarito-piso/gabarito-piso.json", "utf8"));
  const insumos: { id_fixture: string; descricao: string; unidade: string }[] = gabarito.composicao.insumos;
  const precos: { insumo: string; unidade: string; valor: string }[] = gabarito.precos.itens;
  const dataBase = `${gabarito.precos.data_base}-31`;
  const candidatos = precos.map((preco, i) => propria({
    preco_id: String(i + 1), descricao_normalizada: normalizarTexto(insumos.find((x) => x.id_fixture === preco.insumo)!.descricao),
    unidade: preco.unidade, preco_unitario: `${preco.valor}00`, vigente_desde: `${gabarito.precos.data_base}-01`,
  }));
  const linhas = insumos.map((insumo) => resolverLinha({ descricao: insumo.descricao, unidade: insumo.unidade }, candidatos, {}, dataBase));
  assert.deepEqual(linhas.map((l) => [l.situacao, l.unidade]), [["precificado", "m³"], ["precificado", "h"]]);
  assert.ok(decimaisIguais(linhas[0].preco_unitario!, "300.00"));
  assert.ok(decimaisIguais(linhas[1].preco_unitario!, "40.00"));

  const semHora = resolverLinha({ descricao: insumos[1].descricao, unidade: "h" }, [candidatos[0]], {}, dataBase);
  assert.deepEqual([semHora.situacao, semHora.preco_unitario], ["pendente", null]);
});

const consulta = (campos: Partial<ConsultaSinapi> = {}): ConsultaSinapi => ({
  uf: "MT", regime: "nao_desonerado", competencia_pedida: "2026-01",
  referencia: { mes: "2026-01", arquivo: "SINAPI_ficticio_2026_01.xlsx" },
  itens: [
    { tipo: "insumo", codigo: "1001", descricao: "AREIA FICTICIA", unidade: "M3", preco: "90.0000" },
    { tipo: "composicao", codigo: "5002", descricao: "CONTRAPISO FICTICIO", unidade: "M2", preco: "40.1200" },
  ],
  analiticos: null, ...campos,
});
const areia = { codigo_sinapi: "0001001", unidade: "m³" };
const soSinapi = { fontes: ["sinapi" as const] };

test("SINAPI: competência pedida existe, casa por código sem zeros e unidade, com origem rastreável", () => {
  const linha = resolverLinha(areia, [], soSinapi, DATA_BASE, consulta());
  assert.deepEqual([linha.situacao, linha.motivo, linha.fonte, linha.preco_unitario, linha.moeda, linha.unidade, linha.vigente_desde],
    ["precificado", "codigo_sinapi_unidade", "sinapi", "90.0000", "BRL", "M3", "2026-01-01"]);
  assert.deepEqual(linha.sinapi, {
    tipo: "insumo", codigo: "1001", descricao: "AREIA FICTICIA", uf: "MT", regime: "nao_desonerado", competencia: "2026-01",
    competencia_pedida: "2026-01", defasagem_meses: 0, arquivo: "SINAPI_ficticio_2026_01.xlsx", valor_usado: "preco_insumo",
    analitico: null,
  });
  assert.deepEqual([linha.preco_id, linha.tabela_id, linha.fornecedor_id], [null, null, null]);
});

test("SINAPI: competência anterior à pedida informa a defasagem em meses", () => {
  const linha = resolverLinha(areia, [], soSinapi, "2026-03-15",
    consulta({ competencia_pedida: "2026-03", referencia: { mes: "2025-12", arquivo: "f.xlsx" } }));
  assert.equal(linha.sinapi?.competencia, "2025-12");
  assert.equal(linha.sinapi?.defasagem_meses, 3);
  assert.equal(linha.vigente_desde, "2025-12-01");
  assert.match(linha.detalhe, /3 meses antes da pedida \(2026-03\)/);
});

test("SINAPI sem referência para a UF ou o regime fica null com motivo e cai para a fonte seguinte, com aviso", () => {
  const semReferencia = consulta({ uf: "AC", referencia: null, itens: [] });
  const so = resolverLinha(areia, [], soSinapi, DATA_BASE, semReferencia);
  assert.deepEqual([so.situacao, so.motivo, so.preco_unitario, so.fonte], ["pendente", "sem_referencia_sinapi", null, null]);
  assert.match(so.detalhe, /AC, regime não desonerado com competência até 2026-01/);

  const linha = { ...cimento, codigo_sinapi: "1001" };
  const caiu = resolverLinha(linha, [propria({})], { fontes: ["sinapi", "tabela_propria"] }, DATA_BASE, semReferencia);
  assert.deepEqual([caiu.situacao, caiu.fonte, caiu.preco_unitario, caiu.sinapi], ["precificado", "tabela_propria", "32.5000", null]);
  assert.equal(caiu.avisos.length, 1);
  assert.match(caiu.avisos[0], /^SINAPI: não há referência/);
});

test("SINAPI: código ausente na referência ou sem preço na planilha é pendência, nunca zero", () => {
  const ausente = resolverLinha({ codigo_sinapi: "999", unidade: "m³" }, [], soSinapi, DATA_BASE, consulta());
  assert.deepEqual([ausente.motivo, ausente.preco_unitario], ["sem_preco", null]);
  const semPreco = resolverLinha(areia, [], soSinapi, DATA_BASE,
    consulta({ itens: [{ tipo: "insumo", codigo: "1001", descricao: "AREIA FICTICIA", unidade: "M3", preco: null }] }));
  assert.deepEqual([semPreco.motivo, semPreco.preco_unitario], ["sem_preco", null]);
  const semCodigo = resolverLinha({ codigo_sinapi: "A-1", descricao: "Areia", unidade: "m³" }, [], soSinapi, DATA_BASE, consulta());
  assert.equal(semCodigo.motivo, "sem_codigo_sinapi");
});

test("SINAPI: unidade divergente não casa nem é convertida", () => {
  const linha = resolverLinha({ codigo_sinapi: "1001", unidade: "kg" }, [], soSinapi, DATA_BASE, consulta());
  assert.deepEqual([linha.situacao, linha.motivo, linha.preco_unitario], ["pendente", "unidade_divergente", null]);
  assert.match(linha.detalhe, /outra unidade \(M3\)/);
});

test("SINAPI: composição usa o custo fechado e o analítico é só informativo (sem dupla contagem)", () => {
  const analitico: ItemAnalitico[] = [
    { ordem: 1, tipo: "insumo", codigo: "1001", descricao: "AREIA FICTICIA", unidade: "M3", coeficiente: "0.0500000000",
      preco_unitario: "90.0000", itens: null },
    { ordem: 2, tipo: "composicao", codigo: "5001", descricao: "ARGAMASSA FICTICIA", unidade: "M3", coeficiente: "0.0315000000",
      preco_unitario: "480.3000", itens: [
        { ordem: 1, tipo: "insumo", codigo: "1001", descricao: "AREIA FICTICIA", unidade: "M3", coeficiente: "1.0500000000",
          preco_unitario: "90.0000", itens: null },
      ] },
  ];
  const linha = resolverLinha({ codigo_sinapi: "5002", unidade: "m²" }, [], soSinapi, DATA_BASE,
    consulta({ analiticos: new Map([["5002", analitico]]) }));
  assert.equal(linha.preco_unitario, "40.1200");
  assert.equal(linha.sinapi?.valor_usado, "custo_composicao_fechada");
  assert.deepEqual(linha.sinapi?.analitico, analitico);
  assert.match(linha.detalhe, /custo da composição fechada/);

  const oculto = semValores(linha);
  assert.equal(oculto.preco_unitario, null);
  assert.deepEqual(oculto.sinapi?.analitico?.map((i) => [i.preco_unitario, i.itens?.map((f) => f.preco_unitario) ?? null]),
    [[null, null], [null, [null]]]);
  assert.equal(oculto.sinapi?.analitico?.[1].coeficiente, "0.0315000000");
});

test("SINAPI: ciclo na composição vira pendência localizada e cai para a fonte seguinte", () => {
  const linha = resolverLinha({ codigo_sinapi: "5002", unidade: "m²" }, [], soSinapi, DATA_BASE,
    consulta({ analiticos: new Map([["5002", { ciclo: ["5002", "5001", "5002"] }]]) }));
  assert.deepEqual([linha.situacao, linha.motivo, linha.preco_unitario], ["pendente", "ciclo_composicao", null]);
  assert.match(linha.detalhe, /5002 > 5001 > 5002/);
});

test("SINAPI: código que existe como insumo e como composição na mesma unidade vai para revisão; tipo_sinapi desfaz", () => {
  const dupla = consulta({ itens: [
    { tipo: "insumo", codigo: "77", descricao: "X", unidade: "UN", preco: "1.0000" },
    { tipo: "composicao", codigo: "77", descricao: "Y", unidade: "UN", preco: "2.0000" },
  ] });
  const ambigua = resolverLinha({ codigo_sinapi: "77", unidade: "un" }, [], { fontes: ["sinapi", "tabela_propria"] }, DATA_BASE, dupla);
  assert.deepEqual([ambigua.situacao, ambigua.motivo, ambigua.preco_unitario], ["revisao", "tipo_sinapi_ambiguo", null]);
  const composicao = resolverLinha({ codigo_sinapi: "77", tipo_sinapi: "composicao", unidade: "un" }, [], soSinapi, DATA_BASE, dupla);
  assert.equal(composicao.preco_unitario, "2.0000");
});

test("SINAPI por último na política: só entra quando a tabela própria e o fornecedor não têm preço", () => {
  const politica = { fontes: ["tabela_propria", "fornecedor", "sinapi"] as const };
  const linha = { ...cimento, codigo_sinapi: "1001", unidade: "m³" };
  const daPropria = resolverLinha(linha, [propria({ unidade: "m³" })], { fontes: [...politica.fontes] }, DATA_BASE, consulta());
  assert.equal(daPropria.fonte, "tabela_propria");
  const doSinapi = resolverLinha(linha, [propria({ unidade: "m³", vigente_desde: "2027-01-01" })], { fontes: [...politica.fontes] },
    DATA_BASE, consulta());
  assert.deepEqual([doSinapi.fonte, doSinapi.preco_unitario], ["sinapi", "90.0000"]);
  assert.equal(doSinapi.avisos.length, 2);
  assert.match(doSinapi.avisos[0], /^tabela própria: só há preço com vigência posterior/);
  assert.match(doSinapi.avisos[1], /^fornecedor: nenhum preço/);
  assert.equal(resolverLinha(linha, [], {}, DATA_BASE, consulta()).motivo, "sem_preco", "sem sinapi na política, ela não entra");
});

test("linha só com código SINAPI é identificada", () => {
  assert.equal(resolverLinha({ codigo_sinapi: "1001", unidade: "m³" }, [], {}, DATA_BASE).motivo, "sem_preco");
});
