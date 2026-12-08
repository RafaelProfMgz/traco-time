import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import {
  ReferenciaSinapiAusente, type ItemComposicao, type ItemSinapi, type ParametrosCodigos, type Referencia, type Regime, type Uf,
} from "../../sinapi/sinapi.module";
import { politicaPadrao, type PoliticaDaEmpresa } from "../domain/politica-preco";
import type { CandidatoDePreco, PedidoDePrecos } from "../domain/preco-por-linha";
import {
  PrecoPorLinhaService, type FiltroCandidatos, type FonteSinapi, type PrecoPorLinhaRepositorio,
} from "./preco-por-linha.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;
const EMPRESA = "00000000-0000-4000-8000-000000000001";
const concreto: CandidatoDePreco = {
  fonte: "tabela_propria", preco_id: "7", codigo: null, descricao_normalizada: "concreto de teste", unidade: "m³",
  preco_unitario: "300.0000", vigente_desde: "2026-01-01", tabela_id: "lote-1", fornecedor_id: null, fornecedor: null,
};

function montar(permissoes: string[], candidatos: CandidatoDePreco[] = [concreto], politica = politicaPadrao()) {
  const pedidas: string[] = [];
  const filtros: FiltroCandidatos[] = [];
  const repositorio: PrecoPorLinhaRepositorio = {
    transacao: async (_ator, _empresa, permissao, executar) => {
      pedidas.push(permissao);
      return executar({ candidatos: async (filtro) => (filtros.push(filtro), candidatos), politica: async () => politica },
        { usuarioId: "usuario-1", permissoes });
    },
  };
  const semSinapi = async () => assert.fail("o pedido não habilita a fonte sinapi");
  return { servico: new PrecoPorLinhaService(repositorio, { consultarCodigos: semSinapi, abrirComposicao: semSinapi }), pedidas, filtros };
}

const pedido = {
  data_base: "2026-01-31",
  linhas: [{ descricao: "Concreto de Teste", unidade: "m³" }, { codigo: " C-1 ", descricao: "Concreto de teste", unidade: "m³" }],
};

test("resolver exige orcamento:criar e busca os candidatos uma vez, com códigos e descrições normalizados", async () => {
  const { servico, pedidas, filtros } = montar(["orcamento:criar", "preco:ver"]);
  const resultado = await servico.resolver(ator, EMPRESA, pedido);
  assert.deepEqual(pedidas, ["orcamento:criar"]);
  assert.deepEqual(filtros, [{ fontes: ["tabela_propria", "fornecedor"], codigos: ["C-1"], descricoes: ["concreto de teste"], fornecedores: null }]);
  assert.equal(resultado.pode_ver_precos, true);
  assert.deepEqual(resultado.linhas.map((l) => l.preco_unitario), ["300.0000", "300.0000"]);
});

test("sem preco:ver os valores são omitidos e a fonte, a vigência e o motivo continuam", async () => {
  const { servico } = montar(["orcamento:criar"]);
  const resultado = await servico.resolver(ator, EMPRESA, pedido);
  assert.equal(resultado.pode_ver_precos, false);
  const [linha] = resultado.linhas;
  assert.deepEqual([linha.situacao, linha.preco_unitario, linha.fonte, linha.vigente_desde, linha.motivo],
    ["precificado", null, "tabela_propria", "2026-01-01", "descricao_unidade"]);
});

test("pedido malformado é recusado antes de abrir a transação", async () => {
  const { servico, pedidas } = montar(["orcamento:criar"]);
  for (const data_base of ["2026-01", "2026-02-30", "31/01/2026"]) {
    await assert.rejects(() => servico.resolver(ator, EMPRESA, { ...pedido, data_base }), RangeError);
  }
  await assert.rejects(() => servico.resolver(ator, EMPRESA, { ...pedido, fontes: ["cotacao" as never] }), RangeError);
  await assert.rejects(() => servico.resolver(ator, EMPRESA, { ...pedido, linhas: Array(1001).fill(pedido.linhas[0]) }), RangeError);
  assert.deepEqual(pedidas, []);
});

test("sem fonte habilitada não consulta o banco e toda linha fica pendente", async () => {
  const { servico, filtros } = montar(["orcamento:criar", "preco:ver"]);
  const resultado = await servico.resolver(ator, EMPRESA, { ...pedido, fontes: [] });
  assert.deepEqual(filtros, []);
  assert.deepEqual(resultado.linhas.map((l) => [l.situacao, l.preco_unitario]), [["pendente", null], ["pendente", null]]);
});

const doFornecedor = (fornecedor_id: string, preco_unitario: string): CandidatoDePreco => ({
  ...concreto, fonte: "fornecedor", preco_id: `pf-${fornecedor_id}`, tabela_id: null, fornecedor_id, fornecedor: `Fornecedor ${fornecedor_id}`,
  preco_unitario,
});
const salva = (campos: Partial<PoliticaDaEmpresa>): PoliticaDaEmpresa =>
  ({ ...politicaPadrao(), padrao: false, atualizada_em: "2026-12-01T12:00:00Z", ...campos });

test("sem fontes no pedido vale a política salva: ordem, cotação externa cedendo com aviso e fornecedor preferido", async () => {
  const politica = salva({
    fontes: ["cotacao_externa", "fornecedor", "tabela_propria"], fornecedor_preferido: { id: "f-2", razao_social: "Fornecedor f-2", ativo: true },
  });
  const { servico, filtros } = montar(["orcamento:criar", "preco:ver"], [concreto, doFornecedor("f-1", "310.0000"), doFornecedor("f-2", "320.0000")], politica);
  const resultado = await servico.resolver(ator, EMPRESA, pedido);
  assert.deepEqual(resultado.fontes, ["cotacao_externa", "fornecedor", "tabela_propria"]);
  assert.deepEqual(filtros.map((f) => f.fontes), [["fornecedor", "tabela_propria"]]);
  const [linha] = resultado.linhas;
  assert.deepEqual([linha.situacao, linha.fonte, linha.fornecedor_id, linha.preco_unitario], ["precificado", "fornecedor", "f-2", "320.0000"]);
  assert.match(linha.avisos[0], /^cotação externa: /);
});

test("sem preferido os fornecedores empatam; fontes e fornecedores do pedido prevalecem sobre a política salva", async () => {
  const candidatos = [concreto, doFornecedor("f-1", "310.0000"), doFornecedor("f-2", "320.0000")];
  const semPreferido = montar(["orcamento:criar", "preco:ver"], candidatos, salva({ fontes: ["fornecedor"] }));
  assert.equal((await semPreferido.servico.resolver(ator, EMPRESA, pedido)).linhas[0].situacao, "revisao");
  const politica = salva({ fontes: ["fornecedor"], fornecedor_preferido: { id: "f-2", razao_social: "Fornecedor f-2", ativo: true } });
  const { servico } = montar(["orcamento:criar", "preco:ver"], candidatos, politica);
  assert.equal((await servico.resolver(ator, EMPRESA, { ...pedido, fontes: ["tabela_propria"] })).linhas[0].fonte, "tabela_propria");
  const lista = await servico.resolver(ator, EMPRESA, { ...pedido, fornecedores: ["f-1", "f-2"] });
  assert.equal(lista.linhas[0].fornecedor_id, "f-1");
});

type RefFalsa = { referencia: Referencia; itens: ItemSinapi[]; composicoes?: Record<string, ItemComposicao[]> };

const ref = (mes: string, regime: Regime = "nao_desonerado"): Referencia =>
  ({ uf: "MT", mes, regime, arquivo: `SINAPI_ficticio_${mes}.xlsx`, importado_em: "2026-09-01T00:00:00.000Z" });
const insumoS = (codigo: string, unidade: string, preco: string | null): ItemSinapi =>
  ({ tipo: "insumo", codigo, descricao: `INSUMO ${codigo}`, unidade, classificacao: null, origem_preco: null, preco });
const composicaoS = (codigo: string, unidade: string, custo: string | null): ItemSinapi =>
  ({ tipo: "composicao", codigo, descricao: `COMPOSICAO ${codigo}`, unidade, grupo: null, situacao: null, custo, percentual_as: null });
const item = (ordem: number, tipo: "insumo" | "composicao", codigo: string, coeficiente: string, preco: string | null): ItemComposicao =>
  ({ ordem, tipo, codigo, descricao: `${tipo} ${codigo}`, unidade: "M3", coeficiente, preco_unitario: preco });

/** Mesmo contrato da `SinapiPublica`: a referência mais recente até `ate`, nunca posterior; sem nenhuma lança. */
function sinapiFalso(refs: RefFalsa[]) {
  const consultas: ParametrosCodigos[] = [];
  const abertas: string[] = [];
  const fonte: FonteSinapi = {
    consultarCodigos: async (p) => {
      consultas.push(p);
      const [achada] = refs.filter((r) => r.referencia.uf === p.uf && r.referencia.regime === p.regime && r.referencia.mes <= p.ate)
        .sort((a, b) => (a.referencia.mes < b.referencia.mes ? 1 : -1));
      if (!achada) throw new ReferenciaSinapiAusente(p.uf as Uf, p.regime as Regime, p.ate);
      return { referencia: achada.referencia, itens: achada.itens.filter((i) => p.codigos.includes(i.codigo)) };
    },
    abrirComposicao: async (p) => {
      abertas.push(p.codigo);
      const achada = refs.find((r) => r.referencia.regime === p.regime && r.referencia.mes === p.mes)!;
      const composicao = achada.itens.find((i) => i.tipo === "composicao" && i.codigo === p.codigo);
      const itens = achada.composicoes?.[p.codigo];
      return composicao?.tipo === "composicao" && itens ? { referencia: achada.referencia, composicao, itens } : null;
    },
  };
  return { fonte, consultas, abertas };
}

function comSinapi(permissoes: string[], refs: RefFalsa[], candidatos: CandidatoDePreco[] = [], politica = politicaPadrao()) {
  const ordem: string[] = [];
  const sinapi = sinapiFalso(refs);
  const repositorio: PrecoPorLinhaRepositorio = {
    transacao: async (_ator, _empresa, _permissao, executar) => {
      ordem.push("transacao");
      return executar({ candidatos: async () => candidatos, politica: async () => politica }, { usuarioId: "usuario-1", permissoes });
    },
  };
  const consultar = sinapi.fonte.consultarCodigos;
  sinapi.fonte.consultarCodigos = async (p) => (ordem.push("sinapi"), consultar(p));
  return { servico: new PrecoPorLinhaService(repositorio, sinapi.fonte), ordem, ...sinapi };
}

const referencias: RefFalsa[] = [
  { referencia: ref("2026-07"), itens: [insumoS("1001", "M3", "88.0000")] },
  { referencia: ref("2026-09"), itens: [insumoS("1001", "M3", "99.0000")] },
  { referencia: ref("2026-08", "desonerado"), itens: [insumoS("1001", "M3", "85.0000")] },
];
const pedidoSinapi = (campos: Partial<PedidoDePrecos> = {}): PedidoDePrecos => ({
  data_base: "2026-08-20", fontes: ["sinapi"], sinapi: { uf: "mt", regime: "nao_desonerado" },
  linhas: [{ codigo_sinapi: "01001", unidade: "m³" }], ...campos,
});

test("SINAPI: competência futura não entra; vale a última até o mês da data-base, com a defasagem", async () => {
  const { servico, consultas, ordem } = comSinapi(["orcamento:criar", "preco:ver"], referencias);
  const { linhas: [linha] } = await servico.resolver(ator, EMPRESA, pedidoSinapi());
  assert.deepEqual(consultas, [{ uf: "MT", regime: "nao_desonerado", ate: "2026-08", codigos: ["1001"] }]);
  assert.deepEqual(ordem, ["transacao", "sinapi"], "o SINAPI só é lido depois de autorizar o ator");
  assert.deepEqual([linha.preco_unitario, linha.sinapi?.competencia, linha.sinapi?.competencia_pedida, linha.sinapi?.defasagem_meses],
    ["88.0000", "2026-07", "2026-08", 1]);
});

test("SINAPI: competência pedida exata e regime separam as referências", async () => {
  const { servico } = comSinapi(["orcamento:criar", "preco:ver"], referencias);
  const julho = await servico.resolver(ator, EMPRESA, pedidoSinapi({ sinapi: { uf: "MT", regime: "nao_desonerado", mes: "2026-07" } }));
  assert.deepEqual([julho.linhas[0].preco_unitario, julho.linhas[0].sinapi?.defasagem_meses], ["88.0000", 0]);
  const desonerado = await servico.resolver(ator, EMPRESA, pedidoSinapi({ sinapi: { uf: "MT", regime: "desonerado" } }));
  assert.deepEqual([desonerado.linhas[0].preco_unitario, desonerado.linhas[0].sinapi?.regime], ["85.0000", "desonerado"]);
});

test("SINAPI: UF ou regime sem referência cai para a próxima fonte com aviso; sem outra fonte fica pendente", async () => {
  const { servico } = comSinapi(["orcamento:criar", "preco:ver"], [referencias[0]], [concreto]);
  const linhas = [{ codigo_sinapi: "1001", descricao: "Concreto de teste", unidade: "m³" }];
  const outraUf = await servico.resolver(ator, EMPRESA, pedidoSinapi({
    fontes: ["sinapi", "tabela_propria"], sinapi: { uf: "SP", regime: "nao_desonerado" }, linhas,
  }));
  assert.deepEqual([outraUf.linhas[0].fonte, outraUf.linhas[0].preco_unitario], ["tabela_propria", "300.0000"]);
  assert.match(outraUf.linhas[0].avisos[0], /SP, regime não desonerado/);
  const outroRegime = await servico.resolver(ator, EMPRESA, pedidoSinapi({ sinapi: { uf: "MT", regime: "desonerado" }, linhas }));
  assert.deepEqual([outroRegime.linhas[0].situacao, outroRegime.linhas[0].motivo, outroRegime.linhas[0].preco_unitario],
    ["pendente", "sem_referencia_sinapi", null]);
});

test("SINAPI analítico: filha aberta na mesma referência, custo fechado usado uma vez; ciclo é detectado", async () => {
  const comFilha: RefFalsa = {
    referencia: ref("2026-08"),
    itens: [composicaoS("5002", "M2", "40.1200"), composicaoS("5001", "M3", "480.3000"), composicaoS("6001", "M2", "10.0000"),
      composicaoS("6002", "M3", "5.0000")],
    composicoes: {
      "5002": [item(1, "composicao", "5001", "0.0315000000", "480.3000")],
      "5001": [item(1, "insumo", "1001", "1.0500000000", "90.0000")],
      "6001": [item(1, "composicao", "6002", "1.0000000000", "5.0000")],
      "6002": [item(1, "composicao", "6001", "1.0000000000", "10.0000")],
    },
  };
  const { servico, abertas } = comSinapi(["orcamento:criar", "preco:ver"], [comFilha]);
  const resultado = await servico.resolver(ator, EMPRESA, pedidoSinapi({
    sinapi: { uf: "MT", regime: "nao_desonerado", analitico: true },
    linhas: [{ codigo_sinapi: "5002", unidade: "m²" }, { codigo_sinapi: "6001", unidade: "m²" }],
  }));
  const [contrapiso, ciclo] = resultado.linhas;
  assert.deepEqual([contrapiso.preco_unitario, contrapiso.sinapi?.valor_usado], ["40.1200", "custo_composicao_fechada"]);
  assert.deepEqual(contrapiso.sinapi?.analitico?.map((i) => [i.codigo, i.coeficiente, i.itens?.map((f) => f.codigo)]),
    [["5001", "0.0315000000", ["1001"]]]);
  assert.deepEqual([ciclo.situacao, ciclo.motivo, ciclo.preco_unitario], ["pendente", "ciclo_composicao", null]);
  assert.match(ciclo.detalhe, /6001 > 6002 > 6001/);
  assert.equal(new Set(abertas).size, abertas.length, "cada composição é aberta uma vez por pedido");

  const { servico: semAnalitico, abertas: nenhuma } = comSinapi(["orcamento:criar", "preco:ver"], [comFilha]);
  const simples = await semAnalitico.resolver(ator, EMPRESA, pedidoSinapi({ linhas: [{ codigo_sinapi: "5002", unidade: "m²" }] }));
  assert.deepEqual([simples.linhas[0].preco_unitario, simples.linhas[0].sinapi?.analitico, nenhuma], ["40.1200", null, []]);
});

test("SINAPI sem preco:ver: valores omitidos, inclusive no analítico; origem e competência continuam", async () => {
  const comFilha: RefFalsa = {
    referencia: ref("2026-08"), itens: [composicaoS("5001", "M3", "480.3000")],
    composicoes: { "5001": [item(1, "insumo", "1001", "1.0500000000", "90.0000")] },
  };
  const { servico } = comSinapi(["orcamento:criar"], [comFilha]);
  const resultado = await servico.resolver(ator, EMPRESA, pedidoSinapi({
    sinapi: { uf: "MT", regime: "nao_desonerado", analitico: true }, linhas: [{ codigo_sinapi: "5001", unidade: "m³" }],
  }));
  const [linha] = resultado.linhas;
  assert.equal(resultado.pode_ver_precos, false);
  assert.deepEqual([linha.situacao, linha.preco_unitario, linha.fonte, linha.sinapi?.competencia, linha.sinapi?.analitico?.[0].preco_unitario,
    linha.sinapi?.analitico?.[0].coeficiente], ["precificado", null, "sinapi", "2026-08", null, "1.0500000000"]);
});

test("política salva com SINAPI e pedido sem UF e regime: a fonte cede à seguinte com aviso, sem consultar a referência", async () => {
  const { servico, ordem } = comSinapi(["orcamento:criar", "preco:ver"], referencias, [concreto], salva({ fontes: ["sinapi", "tabela_propria"] }));
  const resultado = await servico.resolver(ator, EMPRESA, {
    data_base: "2026-09-30", linhas: [{ descricao: "Concreto de teste", codigo_sinapi: "1001", unidade: "m³" }],
  });
  assert.deepEqual(ordem, ["transacao"]);
  assert.deepEqual([resultado.linhas[0].fonte, resultado.linhas[0].avisos],
    ["tabela_propria", ["SINAPI: UF e regime da referência não foram informados."]]);
});

test("SINAPI: falha da fonte é erro, nunca linha sem preço", async () => {
  const { servico, fonte } = comSinapi(["orcamento:criar", "preco:ver"], referencias);
  fonte.consultarCodigos = async () => { throw new Error("banco fora"); };
  await assert.rejects(() => servico.resolver(ator, EMPRESA, pedidoSinapi()), /banco fora/);
});

test("SINAPI: parâmetros inválidos são recusados antes de abrir a transação", async () => {
  const { servico, ordem } = comSinapi(["orcamento:criar", "preco:ver"], referencias);
  for (const sinapi of [undefined, { uf: "XX", regime: "nao_desonerado" }, { uf: "MT", regime: "onerado" },
    { uf: "MT", regime: "nao_desonerado", mes: "2026-8" }, { uf: "MT", regime: "nao_desonerado", mes: "2026-09" },
    { uf: "MT", regime: "nao_desonerado", analitico: "sim" as never }]) {
    await assert.rejects(() => servico.resolver(ator, EMPRESA, pedidoSinapi({ sinapi })), RangeError, JSON.stringify(sinapi));
  }
  assert.deepEqual(ordem, []);
});
