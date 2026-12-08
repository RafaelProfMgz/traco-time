import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import { ComposicaoInvalida, type Composicao, type ItemComposicao, type NovaComposicao } from "../domain/composicao";
import { ComposicoesService, publicarVersao, type ComposicoesEmpresaTx } from "./composicoes.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;

const item = (campos: Partial<ItemComposicao> = {}): ItemComposicao => ({
  tipo: "material", codigo: "c", descricao: "Concreto de teste", unidade: "m³", coeficiente: "1.0000000000", especialidade: null,
  perda_pct: "0.0000", perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null, ...campos,
});

const nova = (campos: Partial<NovaComposicao> = {}): NovaComposicao => ({
  codigo: "A", descricao: "Piso de teste", unidade: "m³", vigente_desde: "2026-01-01", usa_custo: "filhos", itens: [item()], ...campos,
});

function txFalsa(dados: {
  ultima?: { versao: number; vigente_desde: string } | null; existentes?: string[]; filhas?: Record<string, string[]>;
  obtidas?: Map<string, Composicao>;
} = {}) {
  const chamadas: unknown[][] = [];
  const tx: ComposicoesEmpresaTx = {
    travar: async (codigo) => { chamadas.push(["travar", codigo]); },
    ultima: async () => dados.ultima ?? null,
    existentes: async (codigos, data) => { chamadas.push(["existentes", codigos, data]); return codigos.filter((c) => dados.existentes?.includes(c)); },
    filhasDe: async (codigos) => new Map(codigos.flatMap((c) => dados.filhas?.[c] ? [[c, dados.filhas[c]] as [string, string[]]] : [])),
    inserir: async (n, versao) => { chamadas.push(["inserir", n.codigo, versao]); return { ...n, id: "v", versao, origem: "empresa" }; },
    obter: async (...argumentos) => { chamadas.push(["obter", ...argumentos]); return dados.obtidas ?? new Map(); },
    listar: async (...argumentos) => { chamadas.push(["listar", ...argumentos]); return []; },
  };
  return { tx, chamadas };
}

const locs = async (promessa: Promise<unknown>) => {
  try {
    await promessa;
  } catch (erro) {
    assert.ok(erro instanceof ComposicaoInvalida);
    return erro.detail.map((d) => [(d as { loc: unknown[] }).loc.join("."), (d as { msg: string }).msg]);
  }
  assert.fail("esperava ComposicaoInvalida");
};

test("publicarVersao trava o código e grava a versão seguinte à última", async () => {
  const { tx, chamadas } = txFalsa({ ultima: { versao: 2, vigente_desde: "2026-01-01" } });
  const gravada = await publicarVersao(tx, nova());
  assert.equal(gravada.versao, 3);
  assert.deepEqual(chamadas, [["travar", "A"], ["inserir", "A", 3]]);
});

test("vigência anterior à última publicada é recusada (a vigência só avança)", async () => {
  const { tx } = txFalsa({ ultima: { versao: 1, vigente_desde: "2026-03-01" } });
  const [[loc, msg]] = await locs(publicarVersao(tx, nova({ vigente_desde: "2026-02-01" })));
  assert.equal(loc, "body.vigente_desde");
  assert.match(msg, /2026-03-01, versão 1/);
});

test("filha inexistente na data é recusada no item; filha existente consulta a data da versão", async () => {
  const servico = (filha: string) => item({ tipo: "servico", codigo: filha, composicao_filha_codigo: filha });
  const { tx, chamadas } = txFalsa({ existentes: ["B"] });
  const falhas = await locs(publicarVersao(tx, nova({ itens: [servico("B"), servico("Z")] })));
  assert.deepEqual(falhas.map(([loc]) => loc), ["body.itens.1.composicao_filha_codigo"]);
  assert.match(falhas[0][1], /Z não encontrada com vigência até 2026-01-01/);
  assert.deepEqual(chamadas[1], ["existentes", ["B", "Z"], "2026-01-01"]);
});

test("ciclo de filhas é recusado com o caminho; auto-referência também", async () => {
  const servico = (filha: string) => item({ tipo: "servico", codigo: filha, composicao_filha_codigo: filha });
  const { tx } = txFalsa({ existentes: ["B", "C"], filhas: { B: ["C"], C: ["A"] } });
  assert.deepEqual(await locs(publicarVersao(tx, nova({ itens: [item(), servico("B")] }))),
    [["body.itens.1.composicao_filha_codigo", "Value error, ciclo de composições: A -> B -> C -> A"]]);
  assert.deepEqual(await locs(publicarVersao(txFalsa().tx, nova({ itens: [servico("A")] }))),
    [["body.itens.0.composicao_filha_codigo", "Value error, ciclo de composições: A -> A"]]);
});

test("criar autoriza com insumo:gerenciar e devolve invalido (422) do corpo ou da regra, sem gravar", async () => {
  const permissoes: string[] = [];
  const { tx, chamadas } = txFalsa({ ultima: { versao: 1, vigente_desde: "2026-05-01" } });
  const servico = new ComposicoesService({ transacao: async (_a, _e, permissao, executar) => { permissoes.push(permissao); return executar(tx); } });
  assert.deepEqual(await servico.criar(ator, "e", () => ({ ok: false, detail: [{ type: "missing" }] })), { invalido: [{ type: "missing" }] });
  const regra = await servico.criar(ator, "e", () => ({ ok: true, valor: nova() }));
  assert.ok("invalido" in regra && regra.invalido.length === 1);
  assert.equal(chamadas.some(([nome]) => nome === "inserir"), false);
  assert.deepEqual(permissoes, ["insumo:gerenciar", "insumo:gerenciar"]);
});

test("obter devolve null na ausência; obterVarias valida antes e lê com insumo:ver", async () => {
  const permissoes: string[] = [];
  const achada = { codigo: "A" } as Composicao;
  const { tx, chamadas } = txFalsa({ obtidas: new Map([["A", achada]]) });
  const servico = new ComposicoesService({ transacao: async (_a, _e, permissao, executar) => { permissoes.push(permissao); return executar(tx); } });
  assert.equal(await servico.obter(ator, "e", { codigo: "A", data_base: "2026-01-31" }), achada);
  assert.equal(await servico.obter(ator, "e", { codigo: "B", data_base: "2026-01-31", origens: ["comum"] }), null);
  assert.deepEqual(chamadas, [["obter", ["A"], "2026-01-31", ["empresa", "comum"]], ["obter", ["B"], "2026-01-31", ["comum"]]]);
  await assert.rejects(servico.obter(ator, "e", { codigo: "A", data_base: "31/01/2026" }), RangeError);
  assert.deepEqual(permissoes, ["insumo:ver", "insumo:ver"]);
});
