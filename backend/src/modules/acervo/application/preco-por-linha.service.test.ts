import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import type { CandidatoDePreco } from "../domain/preco-por-linha";
import { PrecoPorLinhaService, type FiltroCandidatos, type PrecoPorLinhaRepositorio } from "./preco-por-linha.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;
const EMPRESA = "00000000-0000-4000-8000-000000000001";
const concreto: CandidatoDePreco = {
  fonte: "tabela_propria", preco_id: "7", codigo: null, descricao_normalizada: "concreto de teste", unidade: "m³",
  preco_unitario: "300.0000", vigente_desde: "2026-01-01", tabela_id: "lote-1", fornecedor_id: null, fornecedor: null,
};

function montar(permissoes: string[], candidatos: CandidatoDePreco[] = [concreto]) {
  const pedidas: string[] = [];
  const filtros: FiltroCandidatos[] = [];
  const repositorio: PrecoPorLinhaRepositorio = {
    transacao: async (_ator, _empresa, permissao, executar) => {
      pedidas.push(permissao);
      return executar({ candidatos: async (filtro) => (filtros.push(filtro), candidatos) }, { usuarioId: "usuario-1", permissoes });
    },
  };
  return { servico: new PrecoPorLinhaService(repositorio), pedidas, filtros };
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
  await assert.rejects(() => servico.resolver(ator, EMPRESA, { ...pedido, fontes: ["sinapi" as never] }), RangeError);
  await assert.rejects(() => servico.resolver(ator, EMPRESA, { ...pedido, linhas: Array(1001).fill(pedido.linhas[0]) }), RangeError);
  assert.deepEqual(pedidas, []);
});

test("sem fonte habilitada não consulta o banco e toda linha fica pendente", async () => {
  const { servico, filtros } = montar(["orcamento:criar", "preco:ver"]);
  const resultado = await servico.resolver(ator, EMPRESA, { ...pedido, fontes: [] });
  assert.deepEqual(filtros, []);
  assert.deepEqual(resultado.linhas.map((l) => [l.situacao, l.preco_unitario]), [["pendente", null], ["pendente", null]]);
});
