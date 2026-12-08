import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { LinhaDoRascunho, RevisaoGravada } from "../domain/revisao";
import {
  RevisoesService, type PedidoDeRevisao, type RevisaoParaGravar, type RevisoesRepositorio, type RevisoesTransacao,
} from "./revisoes.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;
const ORC = "00000000-0000-4000-8000-0000000000aa";
const CHAVE = "11111111-1111-4111-8111-111111111111";
const VERSAO = "a".repeat(64);

const linha = (descricao: string, quantidade: string, custo: string | null): LinhaDoRascunho => ({
  item_id: "00000000-0000-4000-8000-000000000001", descricao, unidade: "un", quantidade, custo_unitario: custo, estatistica: "manual",
  estatistica_custo: custo === null ? null : "manual", ajustado: false, justificativa_ajuste: null, n_obras: null, origens: [],
});

function montar(permissoes = ["preco:ver", "projeto:ver"]) {
  const gravadas: (RevisaoParaGravar & { orcamento_id: string })[] = [];
  const estado = { versao: VERSAO, rascunho: [linha("Concreto", "100.0000", "300.0000"), linha("Hora", "50.0000", "40.0000")] };
  const tx: RevisoesTransacao = {
    bloquearOrcamento: async (id) => (id === ORC ? { codigo: "ORC-2026-0001", titulo: "Piso" } : undefined),
    orcamentoExiste: async (id) => id === ORC,
    numeroDaChave: async (_id, chave) => gravadas.find((g) => g.chave_idempotencia === chave)?.numero ?? null,
    versaoDoRascunho: async () => estado.versao,
    linhasDoRascunho: async () => estado.rascunho,
    proximoNumero: async () => gravadas.length + 1,
    nomeDoUsuario: async () => "Fulana",
    inserir: async (orcamento_id, revisao) => { gravadas.push({ ...revisao, orcamento_id }); },
    revisao: async (_id, numero) => {
      const g = gravadas.find((r) => r.numero === numero);
      return g && ({ ...g, id: `rev-${numero}`, criada_em: "2026-12-08T12:00:00Z" } as unknown as RevisaoGravada);
    },
    resumos: async () => [],
  };
  const repositorio: RevisoesRepositorio = {
    transacao: async (_ator, _empresa, _permissao, executar) => executar(tx, { usuarioId: "usuario-1", permissoes }),
  };
  return { servico: new RevisoesService(repositorio), gravadas, estado };
}

const pedido = (campos: Partial<PedidoDeRevisao> = {}) => () => ({
  ok: true as const,
  valor: { id: ORC, dados: {
    chave_idempotencia: CHAVE, estado: "preliminar" as const, escopo: null, exclusoes: null, premissas: null, bdi_pct: "10.00",
    data_base: "2026-01-31", servicos: [], rascunho_versao: null, ...campos,
  } },
});

test("emitir grava a revisão 1 do rascunho com os totais do gabarito; a mesma chave devolve a mesma, sem duplicar", async () => {
  const { servico, gravadas, estado } = montar();
  const primeira = await servico.emitir(ator, undefined, pedido());
  assert.ok("criada" in primeira);
  assert.deepEqual([primeira.criada.numero, primeira.criada.custo_direto, primeira.criada.preco_final, primeira.criada.responsavel],
    [1, "32000.00", "35200.00", { id: "usuario-1", nome: "Fulana" }]);
  estado.rascunho = [linha("Concreto", "100.0000", "999.0000")];
  estado.versao = "b".repeat(64);
  const repetida = await servico.emitir(ator, undefined, pedido({ estado: "aprovada", rascunho_versao: VERSAO }));
  assert.ok("repetida" in repetida);
  assert.deepEqual([repetida.repetida.numero, repetida.repetida.estado, repetida.repetida.custo_direto], [1, "preliminar", "32000.00"]);
  assert.equal(gravadas.length, 1);
  const outra = await servico.emitir(ator, undefined, pedido({ chave_idempotencia: "22222222-2222-4222-8222-222222222222" }));
  assert.ok("criada" in outra);
  assert.deepEqual([outra.criada.numero, outra.criada.custo_direto, outra.criada.rascunho_versao], [2, "99900.00", "b".repeat(64)]);
});

test("rascunho_versao diferente da atual dá 409 e não grava; igual grava", async () => {
  const { servico, gravadas } = montar();
  await assert.rejects(servico.emitir(ator, undefined, pedido({ rascunho_versao: "c".repeat(64) })),
    (erro: unknown) => erro instanceof ErroAcesso && erro.status === 409 && /rascunho mudou/.test(erro.message));
  assert.equal(gravadas.length, 0);
  assert.ok("criada" in await servico.emitir(ator, undefined, pedido({ rascunho_versao: VERSAO })));
});

test("orçamento fora da empresa dá 404; corpo inválido devolve a lista do 422 sem gravar", async () => {
  const { servico, gravadas } = montar();
  await assert.rejects(servico.emitir(ator, undefined, () => ({ ok: true, valor: { id: "outro", dados: pedido()().valor.dados } })),
    (erro: unknown) => erro instanceof ErroAcesso && erro.status === 404);
  assert.deepEqual(await servico.emitir(ator, undefined, () => ({ ok: false, detail: [{ type: "missing" }] })), { invalido: [{ type: "missing" }] });
  assert.equal(gravadas.length, 0);
});

test("quem não tem preco:ver emite e lê a revisão com quantidades e sem valores; o valor gravado é o real", async () => {
  const { servico, gravadas } = montar(["orcamento:criar"]);
  const emitida = await servico.emitir(ator, undefined, pedido());
  assert.ok("criada" in emitida);
  assert.deepEqual([emitida.criada.custo_direto, emitida.criada.preco_final, emitida.criada.linhas[0].preco_unitario,
    emitida.criada.linhas[0].quantidade, emitida.criada.pode_ver_precos], [null, null, null, "100.0000", false]);
  assert.equal(gravadas[0].custo_direto, "32000.00");
});
