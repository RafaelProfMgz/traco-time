import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { custoFixo, type ItemAtual, type ItemNovo, type MudancasItem, type MudancasOrcamento, type OrcamentoAtual, type OrcamentoNovo } from "../domain/orcamento";
import {
  OrcamentosService, type ItemParaGravar, type Leitura, type OrcamentosRepositorio, type OrcamentosTransacao,
} from "./orcamentos.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;
const ORC = "00000000-0000-4000-8000-0000000000aa";
const AGORA = new Date("2026-11-30T12:00:00Z");

type Linha = ItemParaGravar & { justificativa_ajuste: string | null };

function montar(opcoes: {
  permissoes?: string[]; obras?: number[]; origens?: number[]; modelos?: number[]; existentes?: number; orcamento?: boolean;
} = {}) {
  const chamadas: string[] = [];
  const estado = {
    orcamento: opcoes.orcamento === false ? undefined : { titulo: "T", pedido_texto: "P", observacao: null, status: "rascunho", validado_por: null } as OrcamentoAtual | undefined,
    total: null as string | null,
    itens: [] as Linha[],
    criado: undefined as undefined | Parameters<OrcamentosTransacao["inserirOrcamento"]>[0],
    origens: [] as { item: string; origem: number }[],
    referencias: [] as { obra_id: number; similaridade: string }[],
    comuns: [] as { modelo_versao_id: number; similaridade: string }[],
    mudancasOrcamento: [] as MudancasOrcamento[],
    mudancasItem: [] as MudancasItem[],
    permissao: "",
  };
  let ids = 0;
  const tx: OrcamentosTransacao = {
    proximoCodigo: async () => opcoes.existentes ?? 0,
    obrasDaEmpresa: async (pedidas) => pedidas.filter((id) => (opcoes.obras ?? []).includes(id)),
    origensConsultaveis: async (pedidas) => pedidas.filter((id) => (opcoes.origens ?? []).includes(id)),
    inserirOrcamento: async (dados) => { estado.criado = dados; estado.total = dados.total; chamadas.push("inserirOrcamento"); return ORC; },
    inserirItens: async (_id, itens) => { estado.itens.push(...itens.map((i) => ({ ...i, justificativa_ajuste: null }))); chamadas.push("inserirItens"); },
    inserirOrigens: async (origens) => { estado.origens = origens; },
    inserirReferencias: async (_id, referencias) => { estado.referencias = referencias; },
    modelosPublicados: async (pedidos) => pedidos.filter((id) => (opcoes.modelos ?? []).includes(id)),
    inserirReferenciasComuns: async (_id, referencias) => { estado.comuns = referencias; chamadas.push("inserirReferenciasComuns"); },
    bloquearOrcamento: async () => estado.orcamento,
    atualizarOrcamento: async (_id, mudancas) => { estado.mudancasOrcamento.push(mudancas); },
    item: async (_o, id) => estado.itens.find((i) => i.id === id) as ItemAtual | undefined,
    ultimaOrdem: async () => Math.max(0, ...estado.itens.map((i) => i.ordem)),
    atualizarItem: async (id, mudancas) => {
      estado.mudancasItem.push(mudancas);
      Object.assign(estado.itens.find((i) => i.id === id) as object, mudancas);
    },
    removerItem: async (id) => { estado.itens = estado.itens.filter((i) => i.id !== id); },
    somaDosItens: async () => {
      const comCusto = estado.itens.filter((i) => i.custo_unitario !== null);
      const soma = comCusto.reduce((acc, i) => acc + Number(i.quantidade) * Number(i.custo_unitario), 0);
      return { soma: comCusto.length ? soma.toFixed(8) : null, comCusto: comCusto.length };
    },
    gravarTotal: async (_id, total) => { estado.total = total; chamadas.push(`gravarTotal:${total}`); },
    salvarPonto: async () => { chamadas.push("salvarPonto"); },
    voltarAoPonto: async () => { chamadas.push("voltarAoPonto"); },
    ficha: async () => ({ total: estado.total, itens: estado.itens.length }),
  };
  const repositorio: OrcamentosRepositorio = {
    transacao: async (_ator, _empresa, permissao, executar) => {
      estado.permissao = permissao;
      return executar(tx, { usuarioId: "usuario-1", permissoes: opcoes.permissoes ?? ["preco:ver"] });
    },
  };
  const servico = new OrcamentosService(repositorio, () => AGORA, () => `id-${++ids}`);
  return { servico, estado, chamadas };
}

const ok = <T>(valor: T): (() => Leitura<T>) => () => ({ ok: true, valor });
const item = (campos: Partial<ItemNovo> = {}): ItemNovo => ({
  descricao: "Concreto", unidade: "m³", quantidade: "10", custo_unitario: "2.5", estatistica_quantidade: "mediana",
  estatistica_custo: "media", ajustado: false, n_obras: 3, origens: [], ...campos,
});
const novo = (campos: Partial<OrcamentoNovo> = {}): OrcamentoNovo =>
  ({ titulo: "Galpão", pedido_texto: "Pedido", pedido_md: null, referencias: [], referencias_comuns: [], itens: [item()], ...campos });

test("toda escrita exige orcamento:criar", async () => {
  const { servico, estado } = montar();
  await servico.criar(ator, undefined, ok(novo()));
  assert.equal(estado.permissao, "orcamento:criar");
});

test("corpo inválido volta como 422 antes de qualquer escrita", async () => {
  const { servico, chamadas } = montar();
  const detail = [{ type: "missing" }];
  assert.deepEqual(await servico.criar(ator, undefined, () => ({ ok: false, detail })), { invalido: detail });
  assert.deepEqual(chamadas, []);
});

test("criar grava itens na ordem, código sequencial do ano e total com duas casas", async () => {
  const { servico, estado } = montar({ existentes: 6 });
  const resposta = await servico.criar(ator, undefined, ok(novo({
    itens: [item({ quantidade: "3", custo_unitario: "0.3333" }), item({ custo_unitario: null }), item({ quantidade: "2.5", custo_unitario: "4" })],
  })));
  assert.deepEqual(resposta, { ok: { id: ORC, codigo: "ORC-2026-0007" } });
  assert.equal(estado.criado?.total, "11.00");
  assert.deepEqual(estado.itens.map((i) => [i.id, i.ordem, i.quantidade, i.custo_unitario]),
    [["id-1", 1, "3.0000", "0.3333"], ["id-2", 2, "10.0000", null], ["id-3", 3, "2.5000", "4.0000"]]);
  assert.deepEqual(estado.itens.map((i) => i.estatistica_custo), ["media", null, "media"]);
});

test("sem preco:ver os custos são descartados e o total fica nulo", async () => {
  const { servico, estado } = montar({ permissoes: [] });
  await servico.criar(ator, undefined, ok(novo()));
  assert.equal(estado.criado?.total, null);
  assert.deepEqual(estado.itens.map((i) => [i.custo_unitario, i.estatistica_custo]), [[null, null]]);
});

test("referências de outra empresa e origens não revisadas dão 400", async () => {
  const sem = montar({ obras: [1] });
  await assert.rejects(() => sem.servico.criar(ator, undefined, ok(novo({ referencias: [{ obra_id: 1, similaridade: "10" }, { obra_id: 2, similaridade: "10" }] }))),
    (erro) => erro instanceof ErroAcesso && erro.status === 400 && erro.message === "Obra de referência não encontrada nesta empresa");
  const origem = montar({ origens: [5] });
  await assert.rejects(() => origem.servico.criar(ator, undefined, ok(novo({ itens: [item({ origens: [5, 6] })] }))),
    (erro) => erro instanceof ErroAcesso && erro.status === 400 && erro.message === "Item de origem não encontrado ou ainda não revisado");
  await assert.rejects(() => origem.servico.criar(ator, undefined, ok(novo({ itens: [item({ origens: [2 ** 63] })] }))), ErroAcesso);
  assert.deepEqual(origem.chamadas.filter((c) => c === "inserirOrcamento"), []);
});

test("origens saem ordenadas e sem repetição; referências repetidas ficam com a última", async () => {
  const { servico, estado } = montar({ obras: [1, 2], origens: [3, 5, 9] });
  await servico.criar(ator, undefined, ok(novo({
    referencias: [{ obra_id: 1, similaridade: "10" }, { obra_id: 2, similaridade: "50" }, { obra_id: 1, similaridade: "20" }],
    itens: [item({ origens: [9, 3, 9, 5] })],
  })));
  assert.deepEqual(estado.origens, [{ item: "id-1", origem: 3 }, { item: "id-1", origem: 5 }, { item: "id-1", origem: 9 }]);
  assert.deepEqual(estado.referencias, [{ obra_id: 1, similaridade: "0.2000" }, { obra_id: 2, similaridade: "0.5000" }]);
});

test("total fora de numeric(16, 2) desfaz a escrita e vira erro interno", async () => {
  const { servico, chamadas } = montar();
  const resposta = await servico.criar(ator, undefined, ok(novo({ itens: [item({ quantidade: "99999999999999", custo_unitario: "9999999999" })] })));
  assert.deepEqual(resposta, { interno: true });
  assert.deepEqual(chamadas, ["salvarPonto", "voltarAoPonto"]);
});

test("editar: orçamento inexistente dá 404 e o título nulo só falha depois disso", async () => {
  const { servico } = montar({ orcamento: false });
  await assert.rejects(() => servico.editar(ator, undefined, ok({ id: ORC, dados: { titulo: null } })),
    (erro) => erro instanceof ErroAcesso && erro.status === 404 && erro.message === "Orçamento não encontrado");
  const existente = montar();
  await assert.rejects(() => existente.servico.editar(ator, undefined, ok({ id: ORC, dados: { titulo: null } })),
    (erro) => erro instanceof ErroAcesso && erro.status === 400);
});

test("editar sem mudança não grava", async () => {
  const { servico, estado } = montar();
  await servico.editar(ator, undefined, ok({ id: ORC, dados: { titulo: "T" } }));
  assert.deepEqual(estado.mudancasOrcamento, []);
  await servico.editar(ator, undefined, ok({ id: ORC, dados: { status: "validado" } }));
  assert.deepEqual(estado.mudancasOrcamento, [{ status: "validado", validado_por: "usuario-1", validado_em: "agora" }]);
});

test("adicionar item manual: 404 antes de 403, estatística manual e total recalculado", async () => {
  const sem = montar({ orcamento: false, permissoes: [] });
  await assert.rejects(() => sem.servico.adicionarItem(ator, undefined,
    ok({ id: ORC, dados: { descricao: "d", unidade: "u", quantidade: "1", custo_unitario: "1" } })),
  (erro) => erro instanceof ErroAcesso && erro.status === 404);
  const bloqueado = montar({ permissoes: [] });
  await assert.rejects(() => bloqueado.servico.adicionarItem(ator, undefined,
    ok({ id: ORC, dados: { descricao: "d", unidade: "u", quantidade: "1", custo_unitario: "1" } })),
  (erro) => erro instanceof ErroAcesso && erro.status === 403 && erro.message === "Sem permissão para informar custos");
  const { servico, estado } = montar();
  await servico.adicionarItem(ator, undefined, ok({ id: ORC, dados: { descricao: "Pedreiro", unidade: "h", quantidade: "2", custo_unitario: "10.5" } }));
  await servico.adicionarItem(ator, undefined, ok({ id: ORC, dados: { descricao: "Servente", unidade: "h", quantidade: "1", custo_unitario: null } }));
  assert.deepEqual(estado.itens.map((i) => [i.ordem, i.estatistica, i.estatistica_custo, i.ajustado, i.n_obras]),
    [[1, "manual", "manual", false, null], [2, "manual", null, false, null]]);
  assert.equal(estado.total, "21.00");
});

test("editar item e remover item recalculam o total; sem custo restante o total é nulo", async () => {
  const { servico, estado } = montar();
  await servico.criar(ator, undefined, ok(novo({ itens: [item({ quantidade: "2", custo_unitario: "5" }), item({ quantidade: "1", custo_unitario: "1" })] })));
  assert.equal(estado.total, "11.00");
  await servico.editarItem(ator, undefined, ok({ id: ORC, item: "id-1", dados: { quantidade: "4" } }));
  assert.equal(estado.total, "21.00");
  assert.equal(estado.itens[0].ajustado, true);
  await servico.editarItem(ator, undefined, ok({ id: ORC, item: "id-2", dados: { custo_unitario: null } }));
  assert.equal(estado.total, "20.00");
  await servico.removerItem(ator, undefined, ok({ id: ORC, item: "id-1" }));
  assert.equal(estado.total, null);
});

test("item de outro orçamento ou inexistente dá 404 com a mensagem do legado", async () => {
  const { servico } = montar();
  for (const operacao of [
    () => servico.editarItem(ator, undefined, ok({ id: ORC, item: "nao-existe", dados: {} })),
    () => servico.removerItem(ator, undefined, ok({ id: ORC, item: "nao-existe" })),
  ]) {
    await assert.rejects(operacao, (erro) => erro instanceof ErroAcesso && erro.status === 404 && erro.message === "Item não encontrado neste orçamento");
  }
});

test("custoFixo mantém nulo e escreve quatro casas", () => {
  assert.equal(custoFixo(null), null);
  assert.equal(custoFixo("1"), "1.0000");
});

test("referência comum: só versão publicada do catálogo, gravada uma vez com a similaridade em fração", async () => {
  const { servico, estado } = montar({ obras: [1], modelos: [7] });
  await servico.criar(ator, undefined, ok(novo({
    referencias: [{ obra_id: 1, similaridade: "80" }],
    referencias_comuns: [{ modelo_versao_id: 7, similaridade: "90" }, { modelo_versao_id: 7, similaridade: "95" }],
  })));
  assert.deepEqual(estado.referencias, [{ obra_id: 1, similaridade: "0.8000" }]);
  assert.deepEqual(estado.comuns, [{ modelo_versao_id: 7, similaridade: "0.9500" }]);
});

test("referência comum inexistente ou retirada dá 400 antes de gravar o orçamento", async () => {
  const { servico, chamadas } = montar({ modelos: [7] });
  await assert.rejects(() => servico.criar(ator, undefined, ok(novo({
    referencias_comuns: [{ modelo_versao_id: 7, similaridade: "90" }, { modelo_versao_id: 8, similaridade: "90" }],
  }))), (erro) => erro instanceof ErroAcesso && erro.status === 400 && erro.message === "Obra-modelo não encontrada no catálogo ou retirada");
  assert.equal(chamadas.includes("inserirOrcamento"), false);
});
