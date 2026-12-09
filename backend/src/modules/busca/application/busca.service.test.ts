import assert from "node:assert/strict";
import { test } from "node:test";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { BuscaIndisponivel, type ItemEncontrado, type OrcamentoResumo } from "../domain/busca";
import { BuscaService } from "./busca.service";
import { ATOR, DadosFalsos, MeiliFalso, type Documento, type Tabelas } from "./dobles";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INSUMO = "11111111-1111-4111-8111-111111111111";
const PERMISSOES = { [A]: ["projeto:ver", "orcamento:ver", "insumo:ver", "preco:ver"], [B]: ["projeto:ver", "orcamento:ver"] };

function item(id: number, obra = 1, extras: Partial<ItemEncontrado> = {}): ItemEncontrado {
  return {
    id: String(id), obra_id: obra, obra_nome: `Obra ${obra}`, documento_id: 10, nome_arquivo: "planilha.xlsx", revisao: "01",
    aba: "Orçamento", linha: id, descricao: `Concreto ${id}`, unidade: "m³", quantidade: "10.0000",
    insumo_id: null, insumo_codigo: null, insumo_nome: null, ...extras,
  };
}

function montar(indices: Record<string, Documento[]>, tabelas: Tabelas = {}) {
  const meili = new MeiliFalso(indices);
  const dados = new DadosFalsos(tabelas, PERMISSOES);
  return { meili, dados, busca: new BuscaService(meili, dados) };
}

async function acesso(busca: BuscaService, empresa = A, permissao = "projeto:ver") {
  return busca.acessar(ATOR, empresa, permissao);
}

const itensIndexados = (empresa: string, ids: number[], extras: Documento = {}) =>
  ids.map((id) => ({ id, empresa_id: empresa, obra_id: 1, descricao: `Concreto ${id}`, ...extras }));

test("itens: filtro de empresa vai ao Meilisearch e o resultado volta na ordem do índice", async () => {
  const { busca, meili } = montar(
    { itens: itensIndexados(A, [3, 1, 2]) },
    { itens: [3, 1, 2].map((id) => ({ ...item(id), empresa: A })) },
  );
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "concreto", limite: 20, offset: 0 });
  assert.deepEqual(resultado.itens.map(({ id }) => id), ["3", "1", "2"]);
  assert.equal(resultado.proximo_offset, null);
  assert.equal(resultado.fator_faixa, null);
  assert.equal(resultado.fornecedores, null);
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`]);
  assert.equal("attributesToSearchOn" in meili.chamadas[0].corpo, false);
});

test("itens: com insumo:ver busca em todos os campos e devolve o insumo; sem a permissão restringe os campos", async () => {
  const comInsumo = { ...item(1), empresa: A, insumo_id: INSUMO, insumo_codigo: "C-1", insumo_nome: "Concreto" };
  const { busca, meili } = montar({ itens: itensIndexados(A, [1]) }, { itens: [comInsumo, { ...comInsumo, empresa: B, id: "1" }] });
  const completo = await busca.itens(ATOR, await acesso(busca, A), { q: "concreto", limite: 20, offset: 0 });
  assert.equal(completo.itens[0].insumo_codigo, "C-1");
  assert.equal("attributesToSearchOn" in meili.chamadas[0].corpo, false);

  const restrito = await busca.itens(ATOR, await acesso(busca, B), { q: "concreto", limite: 20, offset: 0 });
  assert.deepEqual(restrito.itens, []);
  assert.deepEqual(meili.chamadas[1].corpo.attributesToSearchOn, ["descricao", "descricao_normalizada", "unidade"]);
});

test("itens: isolamento por empresa mesmo quando o índice ignora o filtro", async () => {
  const { busca, meili } = montar(
    { itens: [...itensIndexados(A, [1]), ...itensIndexados(B, [2])] },
    { itens: [{ ...item(1), empresa: A }, { ...item(2), empresa: B }] },
  );
  meili.ignorarFiltros = true;
  const resultado = await busca.itens(ATOR, await acesso(busca, A), { q: "concreto", limite: 20, offset: 0 });
  assert.deepEqual(resultado.itens.map(({ id }) => id), ["1"]);
});

test("itens: o filtro de empresa isola quem consulta no índice", async () => {
  const { busca } = montar(
    { itens: [...itensIndexados(A, [1]), ...itensIndexados(B, [2])] },
    { itens: [{ ...item(1), empresa: A }, { ...item(2), empresa: B }] },
  );
  const deB = await busca.itens(ATOR, await acesso(busca, B), { q: "concreto", limite: 20, offset: 0 });
  assert.deepEqual(deB.itens.map(({ id }) => id), ["2"]);
});

test("itens: o que o Postgres não confirma (revisão, documento superado, removido) não é exposto", async () => {
  const { busca } = montar({ itens: itensIndexados(A, [1, 2, 3]) }, { itens: [{ ...item(1), empresa: A }, { ...item(3), empresa: A }] });
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "concreto", limite: 20, offset: 0 });
  assert.deepEqual(resultado.itens.map(({ id }) => id), ["1", "3"]);
});

test("itens: pede um hit a mais e informa proximo_offset só quando há próxima página", async () => {
  const todos = Array.from({ length: 5 }, (_, i) => i + 1);
  const { busca, meili } = montar({ itens: itensIndexados(A, todos) }, { itens: todos.map((id) => ({ ...item(id), empresa: A })) });
  const primeira = await busca.itens(ATOR, await acesso(busca), { q: "concreto", limite: 2, offset: 0 });
  assert.deepEqual(primeira.itens.map(({ id }) => id), ["1", "2"]);
  assert.equal(primeira.proximo_offset, 2);
  assert.equal(meili.chamadas[0].corpo.limit, 3);
  const ultima = await busca.itens(ATOR, await acesso(busca), { q: "concreto", limite: 2, offset: 4 });
  assert.deepEqual(ultima.itens.map(({ id }) => id), ["5"]);
  assert.equal(ultima.proximo_offset, null);
  const perto = await busca.itens(ATOR, await acesso(busca), { q: "concreto", limite: 100, offset: 999 });
  assert.equal(meili.chamadas.at(-1)!.corpo.limit, 1);
  assert.equal(perto.proximo_offset, null);
});

test("itens: obra e insumo entram no filtro do Meilisearch e na confirmação", async () => {
  const { busca, meili } = montar({ itens: itensIndexados(A, [1]) }, { itens: [{ ...item(1, 7, { insumo_id: INSUMO }), empresa: A }] });
  await busca.itens(ATOR, await acesso(busca), { q: "x", obraId: 7, insumoId: INSUMO, limite: 20, offset: 0 });
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`, "obra_id = 7", `insumo_id = "${INSUMO}"`]);
});

test("itens: insumo e fornecedor exigem insumo:ver", async () => {
  const { busca, meili } = montar({});
  const semInsumo = await acesso(busca, B);
  for (const extra of [{ insumoId: INSUMO }, { fornecedor: "Gerdau" }]) {
    await assert.rejects(busca.itens(ATOR, semInsumo, { q: "x", limite: 20, offset: 0, ...extra }),
      (erro) => erro instanceof ErroAcesso && erro.status === 403 && erro.message === "Sem permissão para consultar insumos");
  }
  assert.equal(meili.chamadas.length, 0);
});

test("itens: a faixa de quantidade abre até juntar 5 itens e é repetida na consulta final", async () => {
  const quantidades = [100, 105, 118, 120, 140, 300];
  const { busca, meili } = montar(
    { itens: quantidades.map((q, i) => ({ id: i + 1, empresa_id: A, obra_id: 1, descricao: "aço", quantidade: q })) },
    { itens: quantidades.map((_, i) => ({ ...item(i + 1), empresa: A })) },
  );
  const filtroDe = (i: number) => (meili.chamadas[i].corpo.filter as string[]).at(-1);
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "aço", quantidade: 120, limite: 20, offset: 0 });
  assert.equal(resultado.fator_faixa, 1.25);
  assert.equal(meili.chamadas.length, 3);
  assert.equal(filtroDe(0), "quantidade 109.0909 TO 132");
  assert.equal(filtroDe(1), "quantidade 96 TO 150");
  assert.equal(filtroDe(2), "quantidade 96 TO 150");
  assert.equal(meili.chamadas[2].corpo.limit, 21);
  assert.deepEqual(resultado.itens.map(({ id }) => id), ["1", "2", "3", "4", "5"]);
});

test("itens: sem quantidade ou sem faixa que junte 5 itens, a busca segue sem filtro de medida", async () => {
  const { busca, meili } = montar({ itens: [{ id: 1, empresa_id: A, descricao: "aço", quantidade: 5 }] }, { itens: [{ ...item(1), empresa: A }] });
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "aço", quantidade: 5000, limite: 20, offset: 0 });
  assert.equal(resultado.fator_faixa, null);
  assert.equal(meili.chamadas.length, 9);
  assert.deepEqual(meili.chamadas.at(-1)!.corpo.filter, [`empresa_id = "${A}"`]);
});

test("itens: fornecedor sem insumos devolve vazio sem consultar o Meilisearch", async () => {
  const { busca, meili } = montar({}, { fornecedores: [{ id: "f", razao_social: "Gerdau Aços Longos S.A.", nome_fantasia: null, empresa: A, insumos: [] }] });
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "x", fornecedor: "gerdau", limite: 20, offset: 0 });
  assert.deepEqual(resultado, { itens: [], proximo_offset: null, fator_faixa: null, fornecedores: ["Gerdau Aços Longos S.A."] });
  assert.equal(meili.chamadas.length, 0);
});

test("itens: fornecedor parecido filtra pelos insumos dele e só da empresa ativa", async () => {
  const { busca, meili } = montar(
    { itens: [{ id: 1, empresa_id: A, descricao: "vergalhão", insumo_id: INSUMO }] },
    {
      itens: [{ ...item(1, 1, { insumo_id: INSUMO }), empresa: A }],
      fornecedores: [
        { id: "f1", razao_social: "Gerdau Aços Longos S.A. Ltda", nome_fantasia: "Gerdau", empresa: A, insumos: [INSUMO] },
        { id: "f2", razao_social: "Gerdau da outra empresa", nome_fantasia: null, empresa: B, insumos: ["22222222-2222-4222-8222-222222222222"] },
      ],
    },
  );
  const resultado = await busca.itens(ATOR, await acesso(busca), { q: "vergalhão", fornecedor: "gerdao", limite: 20, offset: 0 });
  assert.deepEqual(resultado.fornecedores, ["Gerdau"]);
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`, `insumo_id IN ["${INSUMO}"]`]);
  assert.equal(resultado.itens.length, 1);
});

test("Meilisearch fora do ar vira BuscaIndisponivel em todas as consultas, nunca lista vazia", async () => {
  const { busca, meili } = montar({});
  meili.indisponivel = true;
  const a = await acesso(busca);
  const chamadas = [
    () => busca.itens(ATOR, a, { q: "x", limite: 20, offset: 0 }),
    () => busca.itens(ATOR, a, { q: "x", quantidade: 3, limite: 20, offset: 0 }),
    () => busca.textos(ATOR, a, { q: "x", limite: 10, offset: 0 }),
    () => busca.orcamentos(ATOR, a, "x", 10),
    () => busca.historico(ATOR, a, { q: "x", incluirPendentes: false, limite: 20, offset: 0 }),
    () => busca.selecionarCandidatos(A, "galpão"),
  ];
  for (const chamada of chamadas) await assert.rejects(chamada(), BuscaIndisponivel);
});

test("resultado do Meilisearch fora do formato vira BuscaIndisponivel", async () => {
  const { busca, meili } = montar({});
  const a = await acesso(busca);
  for (const resposta of [{}, { hits: "x" }, { hits: [1] }, { hits: [{ id: "abc" }] }, { hits: [{ id: 1.5 }] }]) {
    meili.resposta = () => resposta;
    await assert.rejects(busca.itens(ATOR, a, { q: "x", limite: 20, offset: 0 }), BuscaIndisponivel);
  }
  meili.resposta = () => ({ hits: [{ id: 1 }] });
  await assert.rejects(busca.textos(ATOR, a, { q: "x", limite: 10, offset: 0 }), BuscaIndisponivel);
  meili.resposta = () => ({ hits: [{ id: "não é uuid" }] });
  await assert.rejects(busca.orcamentos(ATOR, a, "x", 10), BuscaIndisponivel);
  meili.resposta = () => ({ hits: [{ tipo: "outro", registro_id: 1 }] });
  await assert.rejects(busca.historico(ATOR, a, { q: "x", incluirPendentes: false, limite: 20, offset: 0 }), BuscaIndisponivel);
});

const texto = (id: number, empresa: string) => ({
  id: String(id), obra_id: 1, obra_nome: "Obra 1", documento_id: 5, nome_arquivo: "memorial.pdf",
  caminho: "obra/memorial.pdf", revisao: null, pagina: 3, metodo: "pdf", empresa,
});

test("textos: compacta espaços do trecho, confere empresa e marca revisado=false", async () => {
  const { busca, meili } = montar(
    { textos: [
      { id: 1, empresa_id: A, obra_id: 1, texto: "  fundação\n  em «estacas»  " },
      { id: 2, empresa_id: B, obra_id: 1, texto: "de outra empresa" },
    ] },
    { textos: [texto(1, A), texto(2, B)] },
  );
  const resultado = await busca.textos(ATOR, await acesso(busca), { q: "", limite: 10, offset: 0 });
  assert.deepEqual(resultado.textos.map((t) => [t.id, t.trecho]), [["1", "fundação em «estacas»"]]);
  assert.equal(resultado.revisado, false);
  assert.equal(resultado.proximo_offset, null);
  assert.deepEqual(meili.chamadas[0].corpo.highlightPreTag, "«");
  assert.equal(meili.chamadas[0].corpo.cropLength, 40);
  assert.equal(meili.chamadas[0].corpo.limit, 11);
});

test("textos: trecho que o Postgres não reconhece (outra empresa, outra obra) não sai", async () => {
  const { busca, meili } = montar(
    { textos: [{ id: 2, empresa_id: B, obra_id: 1, texto: "segredo" }, { id: 1, empresa_id: A, obra_id: 2, texto: "segredo" }] },
    { textos: [texto(2, B), { ...texto(1, A), obra_id: 2 }] },
  );
  meili.ignorarFiltros = true;
  const resultado = await busca.textos(ATOR, await acesso(busca), { q: "segredo", obraId: 1, limite: 10, offset: 0 });
  assert.deepEqual(resultado.textos, []);
});

const orcamento = (id: string, empresa: string, total: string | null = "100.00"): OrcamentoResumo & { empresa: string } => ({
  id, codigo: `O-${id.slice(0, 2)}`, titulo: "Galpão", status: "rascunho", criado_em: "2026-01-01T00:00:00Z", total,
  autor: null, n_itens: 1, itens_sem_custo: 0, cliente: null, empresa,
});
const O1 = "01111111-1111-4111-8111-111111111111";
const O2 = "02222222-2222-4222-8222-222222222222";
const O3 = "03333333-3333-4333-8333-333333333333";

test("orcamentos: preserva o ranking do índice, omite total sem preco:ver e descarta outra empresa", async () => {
  const { busca, meili } = montar(
    { orcamentos: [O2, O3, O1].map((id, i) => ({ id, empresa_id: i === 1 ? B : A, titulo: "galpão" })) },
    { orcamentos: [orcamento(O1, A), orcamento(O2, A), orcamento(O3, B)] },
  );
  meili.ignorarFiltros = true;
  const comPreco = await busca.orcamentos(ATOR, await acesso(busca, A, "orcamento:ver"), "galpão", 10);
  assert.deepEqual(comPreco.map(({ id }) => id), [O2, O1]);
  assert.equal(comPreco[0].total, "100.00");
  meili.ignorarFiltros = false;
  const semPreco = await busca.orcamentos(ATOR, await acesso(busca, B, "orcamento:ver"), "galpão", 10);
  assert.deepEqual(semPreco.map(({ id }) => id), [O3]);
  assert.equal(semPreco[0].total, null);
  assert.deepEqual(meili.chamadas.at(-1)!.corpo, { q: "galpão", filter: [`empresa_id = "${B}"`], attributesToRetrieve: ["id"], limit: 10 });
});

test("orcamentos: sem hits não consulta o Postgres", async () => {
  const { busca, dados } = montar({ orcamentos: [] });
  assert.deepEqual(await busca.orcamentos(ATOR, await acesso(busca, A, "orcamento:ver"), "x", 10), []);
  assert.deepEqual(dados.leituras, []);
});

const ATRIBUTOS_HISTORICO = [
  "id", "tipo", "registro_id", "titulo", "codigo", "obra_id", "status", "documento_id", "arquivo", "aba", "linha",
];

function registro(id: number | string, empresa: string, extras: Documento = {}) {
  const base = {
    tipo: "controle_proposta", registro_id: id, titulo: `Proposta ${id}`, codigo: null, obra_id: 4, status: "aprovado",
    documento_id: 9, arquivo: "gestao.xlsx", aba: "Controle", linha: Number(id) % 1000, ...extras,
  };
  return {
    indice: { id: `${base.tipo}-${id}`, ...base, empresa_id: empresa, texto: "proposta" },
    banco: {
      empresa, tipo: base.tipo as "controle_proposta", registro_id: String(base.registro_id), obra_id: base.obra_id as number | null,
      status: base.status, documento_id: base.documento_id, arquivo: base.arquivo, aba: base.aba, linha: base.linha,
    },
  };
}

function montarHistorico(registros: ReturnType<typeof registro>[]) {
  const montado = montar({ historico: registros.map(({ indice }) => indice) }, { historico: registros.map(({ banco }) => banco) });
  montado.meili.exibidos.historico = ATRIBUTOS_HISTORICO;
  return montado;
}

const consultaHistorico = { q: "proposta", incluirPendentes: false, limite: 20, offset: 0 };

test("historico: só revisados por padrão, filtro por empresa, tipo e obra, e total estimado", async () => {
  const { busca, meili } = montarHistorico([
    registro(1, A), registro(2, A, { status: "pendente" }), registro(3, B), registro(4, A, { tipo: "centro_custo" }),
  ]);
  const resultado = await busca.historico(ATOR, await acesso(busca), consultaHistorico);
  assert.deepEqual(resultado.registros.map((r) => r.registro_id), ["1", "4"]);
  assert.equal(resultado.total_estimado, 2);
  assert.deepEqual(Object.keys(resultado.registros[0]), ["tipo", "registro_id", "titulo", "codigo", "obra_id", "status", "documento_id", "arquivo", "aba", "linha"]);
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`, "status IN [aprovado, corrigido]"]);

  await busca.historico(ATOR, await acesso(busca), { q: "p", tipo: "centro_custo", obraId: 4, incluirPendentes: false, limite: 5, offset: 10 });
  assert.deepEqual(meili.chamadas[1].corpo, {
    q: "p", filter: [`empresa_id = "${A}"`, "status IN [aprovado, corrigido]", 'tipo = "centro_custo"', "obra_id = 4"], limit: 5, offset: 10,
  });
});

test("historico: incluir_pendentes exige projeto:importar e remove o filtro de status", async () => {
  const { busca, meili, dados } = montarHistorico([registro(2, A, { status: "pendente" })]);
  await assert.rejects(busca.historico(ATOR, await acesso(busca), { ...consultaHistorico, incluirPendentes: true }),
    (erro) => erro instanceof ErroAcesso && erro.status === 403 && erro.message === "Sem permissão para ver dados ainda não revisados");
  assert.equal(meili.chamadas.length, 0);
  const comImportar = { empresa: A, permissoes: ["projeto:ver", "projeto:importar"] };
  const resultado = await busca.historico(ATOR, comImportar, { ...consultaHistorico, incluirPendentes: true });
  assert.deepEqual(resultado.registros.map((r) => r.status), ["pendente"]);
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`]);
  assert.deepEqual(dados.leituras, ["historico"]);
});

test("historico: o índice real não exibe empresa_id; com o filtro ignorado, só sai o que o Postgres confirma para a empresa", async () => {
  const { busca, meili, dados } = montarHistorico([registro(1, B), registro(2, A), registro(3, B, { tipo: "centro_custo" })]);
  meili.ignorarFiltros = true;
  const [hit] = (await meili.buscar("historico", {})).hits as Documento[];
  assert.equal("empresa_id" in hit, false);
  const resultado = await busca.historico(ATOR, await acesso(busca), consultaHistorico);
  assert.deepEqual(resultado.registros.map((r) => r.registro_id), ["2"]);
  assert.deepEqual(dados.leituras, ["historico"]);
});

test("historico: hit que declara outra empresa é descartado antes mesmo de consultar o Postgres", async () => {
  const { busca, meili, dados } = montarHistorico([registro(1, B)]);
  meili.ignorarFiltros = true;
  meili.exibidos.historico = [...ATRIBUTOS_HISTORICO, "empresa_id"];
  assert.deepEqual((await busca.historico(ATOR, await acesso(busca), consultaHistorico)).registros, []);
  assert.deepEqual(dados.leituras, []);
});

test("historico: hit com empresa_id nulo ou de outra empresa nunca é aceito; só o confirmado pela empresa ativa passa", async () => {
  const { busca, meili } = montarHistorico([registro(1, A), registro(2, A), registro(3, B)]);
  meili.resposta = () => ({
    hits: [
      { ...registro(1, A).indice, empresa_id: B },
      { ...registro(2, A).indice, empresa_id: null },
      { ...registro(3, B).indice, empresa_id: A },
      registro(2, A).indice,
    ],
    estimatedTotalHits: 4,
  });
  const resultado = await busca.historico(ATOR, await acesso(busca), consultaHistorico);
  assert.deepEqual(resultado.registros.map((r) => r.registro_id), ["2"]);
});

test("historico: o Postgres manda no status, na obra e no tipo, não o índice desatualizado", async () => {
  const { busca, meili } = montarHistorico([
    registro(1, A), registro(2, A, { obra_id: 5 }), registro(3, A, { tipo: "centro_custo", obra_id: null }), registro(4, A, { status: "pendente" }),
  ]);
  meili.resposta = () => ({ hits: [1, 2, 3, 4].map((id) => ({ ...registro(id, A).indice, obra_id: 4, status: "aprovado", tipo: "controle_proposta" })) });
  const padrao = await busca.historico(ATOR, await acesso(busca), consultaHistorico);
  assert.deepEqual(padrao.registros.map((r) => r.registro_id), ["1", "2"]);
  const daObra = await busca.historico(ATOR, await acesso(busca), { ...consultaHistorico, obraId: 4 });
  assert.deepEqual(daObra.registros.map((r) => r.registro_id), ["1"]);
});

test("historico: o registro devolvido usa origem, status e obra confirmados no Postgres", async () => {
  const { busca, meili } = montarHistorico([registro(1, A, { arquivo: "novo.xlsx", aba: "Nova", linha: 7 })]);
  meili.resposta = () => ({ hits: [{ ...registro(1, A).indice, arquivo: "velho.xlsx", aba: "Velha", linha: 99 }] });
  const [resultado] = (await busca.historico(ATOR, await acesso(busca), consultaHistorico)).registros;
  assert.deepEqual([resultado.arquivo, resultado.aba, resultado.linha], ["novo.xlsx", "Nova", 7]);
});

test("historico: registro_id bigint chega e sai exato, também acima de Number.MAX_SAFE_INTEGER", async () => {
  const maximo = "9223372036854775807";
  const { busca, meili } = montarHistorico([registro(maximo, A, { registro_id: maximo }), registro("42", A)]);
  meili.resposta = () => ({ hits: [
    { ...registro(maximo, A).indice, registro_id: BigInt(maximo) },
    { ...registro("42", A).indice, registro_id: "42" },
  ] });
  const resultado = await busca.historico(ATOR, await acesso(busca), consultaHistorico);
  assert.deepEqual(resultado.registros.map((r) => r.registro_id), [maximo, "42"]);
  meili.resposta = () => ({ hits: [{ ...registro("1", A).indice, registro_id: "9223372036854775808" }] });
  await assert.rejects(busca.historico(ATOR, await acesso(busca), consultaHistorico), BuscaIndisponivel);
});

test("historico: falha do Postgres propaga e nunca vira lista vazia", async () => {
  const { busca, dados } = montarHistorico([registro(1, A)]);
  dados.historico = async () => { throw new Error("banco fora"); };
  await assert.rejects(busca.historico(ATOR, await acesso(busca), consultaHistorico), /banco fora/);
});

test("historico: sem hits não consulta o Postgres", async () => {
  const { busca, dados } = montarHistorico([]);
  assert.deepEqual((await busca.historico(ATOR, await acesso(busca), consultaHistorico)).registros, []);
  assert.deepEqual(dados.leituras, []);
});

test("itens e textos: ids bigint acima de 2^53 chegam ao Postgres como texto e voltam exatos", async () => {
  const maximo = "9223372036854775807";
  const quase = "9007199254740993";
  const { busca, meili, dados } = montar({}, {
    itens: [maximo, quase].map((id) => ({ ...item(1, 1, { id }), empresa: A })),
    textos: [{ ...texto(1, A), id: maximo }],
  });
  const lidos: unknown[] = [];
  const itensOriginal = dados.itens.bind(dados);
  dados.itens = async (...args) => { lidos.push(args[2]); return itensOriginal(...args); };
  meili.resposta = (indice) => indice === "textos"
    ? { hits: [{ id: BigInt(maximo), _formatted: { texto: "a «b»" } }] }
    : { hits: [{ id: BigInt(maximo) }, { id: quase }, { id: ` +${quase} ` }, { id: 7 }] };
  const itens = await busca.itens(ATOR, await acesso(busca), { q: "x", limite: 10, offset: 0 });
  assert.deepEqual(lidos, [[maximo, quase, quase, "7"]]);
  assert.deepEqual(itens.itens.map(({ id }) => id), [maximo, quase, quase]);
  const textos = await busca.textos(ATOR, await acesso(busca), { q: "x", limite: 10, offset: 0 });
  assert.deepEqual(textos.textos.map(({ id }) => id), [maximo]);
  for (const id of [BigInt(maximo) + 1n, "abc", 1.5, null]) {
    meili.resposta = () => ({ hits: [{ id }] });
    await assert.rejects(busca.itens(ATOR, await acesso(busca), { q: "x", limite: 10, offset: 0 }), BuscaIndisponivel);
  }
});

test("itens: limites da faixa de quantidade arredondam com empate para o par, como o Python", async () => {
  const { busca, meili } = montar({});
  await busca.itens(ATOR, await acesso(busca), { q: "x", quantidade: 0.025, limite: 20, offset: 0 });
  const filtros = meili.chamadas.map(({ corpo }) => (corpo.filter as string[]).at(-1));
  assert.equal(filtros[0], "quantidade 0.0227 TO 0.0275");
  assert.equal(filtros[1], "quantidade 0.02 TO 0.0312");
  assert.equal(filtros[2], "quantidade 0.0167 TO 0.0375");
  assert.equal(filtros[3], "quantidade 0.0125 TO 0.05");
});

test("selecionarCandidatos: usa a tipologia e cai para todas as obras da empresa quando não junta 5", async () => {
  const obras = [1, 2, 3, 4, 5, 6].map((id) => ({ id, empresa_id: A, tipologia: id <= 2 ? "galpão" : "ponte" }));
  const { busca, meili } = montar({ obras: [...obras, { id: 99, empresa_id: B, tipologia: "galpão" }] });
  const { ids, fatorFaixa } = await busca.selecionarCandidatos(A, " galpão ");
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6]);
  assert.equal(fatorFaixa, null);
  assert.deepEqual(meili.chamadas.map(({ corpo }) => corpo.q), ["galpão", ""]);
  assert.ok(meili.chamadas.every(({ indice, corpo }) => indice === "obras" && (corpo.filter as string[])[0] === `empresa_id = "${A}"` && corpo.limit === 1000));
});

test("selecionarCandidatos: medidas abrem a faixa e ignoram campos fora da lista ou zerados", async () => {
  const obras = [80, 90, 100, 110, 120, 400].map((area, id) => ({ id: id + 1, empresa_id: A, tipologia: "galpão", area }));
  const { busca, meili } = montar({ obras });
  const { ids, fatorFaixa } = await busca.selecionarCandidatos(A, "galpão", { area: 100, altura: 0 });
  assert.equal(fatorFaixa, 1.25);
  assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  assert.deepEqual((meili.chamadas.at(-1)!.corpo.filter as string[]).at(-1), "area 80 TO 125");
});

test("selecionarCandidatos recusa empresa que não é UUID para não montar filtro com texto livre", async () => {
  const { busca, meili } = montar({});
  await assert.rejects(busca.selecionarCandidatos('x" OR empresa_id != "', "galpão"), TypeError);
  assert.equal(meili.chamadas.length, 0);
});

test("itensOrcados: mesmo caminho de itens, sem insumo, só os campos de quem chama", async () => {
  const comInsumo = { ...item(1, 7, { insumo_id: INSUMO, insumo_codigo: "C-1", insumo_nome: "Concreto" }), empresa: A };
  const { busca, meili } = montar(
    { itens: [...itensIndexados(A, [1]), ...itensIndexados(B, [2])] },
    { itens: [comInsumo, { ...item(2), empresa: B }] },
  );
  const resultado = await busca.itensOrcados(ATOR, await acesso(busca), { texto: "concreto", limite: 10 });
  assert.deepEqual(resultado, {
    itens: [{ descricao: "Concreto 1", unidade: "m³", quantidade: "10.0000", obra_nome: "Obra 7", nome_arquivo: "planilha.xlsx" }],
    fator_faixa: null,
    fornecedores: null,
  });
  assert.deepEqual(meili.chamadas[0].corpo.filter, [`empresa_id = "${A}"`]);
  assert.equal(meili.chamadas[0].corpo.limit, 11);
  assert.equal(meili.chamadas[0].corpo.offset, 0);
});

test("itensOrcados: o que o Postgres não confirma ou é de outra empresa não sai, mesmo com o índice ignorando o filtro", async () => {
  const { busca, meili } = montar(
    { itens: [...itensIndexados(A, [1]), ...itensIndexados(B, [2])] },
    { itens: [{ ...item(2), empresa: B }] },
  );
  meili.ignorarFiltros = true;
  const resultado = await busca.itensOrcados(ATOR, await acesso(busca), { texto: "concreto", limite: 10 });
  assert.deepEqual(resultado.itens, []);
});

test("itensOrcados: quantidade abre a faixa e fornecedor filtra pelos insumos dele", async () => {
  const quantidades = [100, 105, 118, 120, 140];
  const { busca, meili } = montar(
    { itens: quantidades.map((q, i) => ({ id: i + 1, empresa_id: A, obra_id: 1, descricao: "aço", quantidade: q, insumo_id: INSUMO })) },
    {
      itens: quantidades.map((_, i) => ({ ...item(i + 1), empresa: A })),
      fornecedores: [{ id: "f1", razao_social: "Gerdau Aços Longos S.A.", nome_fantasia: "Gerdau", empresa: A, insumos: [INSUMO] }],
    },
  );
  const resultado = await busca.itensOrcados(ATOR, await acesso(busca), {
    texto: "aço", quantidade: 120, fornecedor: "gerdau", limite: 20,
  });
  assert.equal(resultado.fator_faixa, 1.25);
  assert.deepEqual(resultado.fornecedores, ["Gerdau"]);
  assert.equal(resultado.itens.length, 5);
  assert.deepEqual(meili.chamadas.at(-1)!.corpo.filter, [`empresa_id = "${A}"`, `insumo_id IN ["${INSUMO}"]`, "quantidade 96 TO 150"]);
});

test("itensOrcados: fornecedor exige insumo:ver", async () => {
  const { busca, meili } = montar({});
  await assert.rejects(
    busca.itensOrcados(ATOR, await acesso(busca, B), { texto: "x", fornecedor: "Gerdau", limite: 10 }),
    (erro) => erro instanceof ErroAcesso && erro.status === 403,
  );
  assert.equal(meili.chamadas.length, 0);
});

test("itensOrcados: Meilisearch fora do ar vira BuscaIndisponivel, nunca lista vazia", async () => {
  const { busca, meili } = montar({});
  meili.indisponivel = true;
  const a = await acesso(busca);
  await assert.rejects(busca.itensOrcados(ATOR, a, { texto: "x", limite: 10 }), BuscaIndisponivel);
  await assert.rejects(busca.itensOrcados(ATOR, a, { texto: "x", quantidade: 3, limite: 10 }), BuscaIndisponivel);
});

test("itensOrcados: falha do Postgres propaga e nunca vira lista vazia", async () => {
  const { busca, dados } = montar({ itens: itensIndexados(A, [1]) });
  dados.itens = async () => { throw new Error("banco fora do ar"); };
  await assert.rejects(busca.itensOrcados(ATOR, await acesso(busca), { texto: "concreto", limite: 10 }), /banco fora do ar/);
});

test("itensOrcados recusa empresa fora do formato UUID e limite ou quantidade inválidos", async () => {
  const { busca, meili } = montar({});
  const valido = await acesso(busca);
  await assert.rejects(busca.itensOrcados(ATOR, { ...valido, empresa: 'x" OR empresa_id != "' }, { texto: "x", limite: 10 }), TypeError);
  for (const limite of [0, -1, 1.5, 1001, Number.NaN]) {
    await assert.rejects(busca.itensOrcados(ATOR, valido, { texto: "x", limite }), TypeError, String(limite));
  }
  for (const quantidade of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(busca.itensOrcados(ATOR, valido, { texto: "x", quantidade, limite: 10 }), TypeError, String(quantidade));
  }
  assert.equal(meili.chamadas.length, 0);
});

test("global: traz cada grupo da empresa ativa, confirmado no Postgres, e nulo sem a permissão", async () => {
  const busca = new BuscaService(
    new MeiliFalso({
      obras: [{ id: 7, empresa_id: A, nome: "Galpão Norte" }, { id: 8, empresa_id: B, nome: "Galpão de outra" }],
      orcamentos: [{ id: O1, empresa_id: A, titulo: "galpão" }],
      textos: [{ id: 1, empresa_id: A, obra_id: 1, texto: "galpão metálico" }],
    }),
    new DadosFalsos(
      {
        obras: [
          { id: 7, nome: "Galpão Norte", codigo: null, tipologia: "Galpão", cidade: null, uf: "MT", empresa: A },
          { id: 8, nome: "Galpão de outra", codigo: null, tipologia: null, cidade: null, uf: null, empresa: B },
        ],
        orcamentos: [orcamento(O1, A)],
        textos: [texto(1, A)],
        fornecedores: [{ id: INSUMO, razao_social: "Galpão Aço Ltda", nome_fantasia: null, empresa: A, insumos: [] }],
      },
      { [A]: ["obra:ver", "orcamento:ver", "fornecedor:ver", "projeto:ver"], [B]: ["obra:ver"] },
    ),
  );
  const tudo = await busca.global(ATOR, await busca.acessar(ATOR, A, ""), "galpão", 5);
  assert.deepEqual(tudo.obras?.map((o) => o.id), [7]);
  assert.deepEqual(tudo.orcamentos, [{ id: O1, codigo: "O-01", titulo: "Galpão", status: "rascunho", cliente: null }]);
  assert.deepEqual(tudo.fornecedores?.map((f) => f.nome), ["Galpão Aço Ltda"]);
  assert.deepEqual(tudo.documentos?.map((d) => [d.obra_id, d.trecho]), [[1, "galpão metálico"]]);

  const restrito = await busca.global(ATOR, await busca.acessar(ATOR, B, ""), "galpão", 5);
  assert.deepEqual(restrito.obras?.map((o) => o.id), [8]);
  assert.equal(restrito.orcamentos, null);
  assert.equal(restrito.fornecedores, null);
  assert.equal(restrito.documentos, null);
});
