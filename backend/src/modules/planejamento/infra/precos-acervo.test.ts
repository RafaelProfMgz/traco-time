import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcervoPublico, PedidoDePrecos, PrecoDaLinha } from "../../acervo/acervo.module";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { ATOR, EMPRESA_A } from "../application/dobles";
import { PrecosIndisponiveis, PrecosSemPermissao } from "../domain/custos";
import { PrecosDoAcervo } from "./precos-acervo";

const ORCAMENTISTA = { empresa: EMPRESA_A, permissoes: ["obra:ver", "orcamento:criar", "preco:ver"] };
const ENGENHEIRO = { empresa: EMPRESA_A, permissoes: ["obra:ver", "insumo:ver"] };

const LINHA: PrecoDaLinha = {
  situacao: "precificado", motivo: "codigo_unidade", detalhe: "tabela própria: vigência de 2026-01-01.", preco_unitario: "300.00", moeda: "BRL",
  unidade: "m³", fonte: "tabela_propria", preco_id: "p1", tabela_id: "t1", fornecedor_id: null, fornecedor: null, vigente_desde: "2026-01-01",
  empatados: [], avisos: [], sinapi: null,
};

function porta(resolver: (pedido: PedidoDePrecos) => Promise<unknown>) {
  const chamadas: { empresa: string; pedido: PedidoDePrecos }[] = [];
  const adaptador = new PrecosDoAcervo({
    resolverPrecos: (_: unknown, empresa: string, pedido: PedidoDePrecos) => {
      chamadas.push({ empresa, pedido });
      return resolver(pedido);
    },
  } as unknown as AcervoPublico);
  return { adaptador, chamadas };
}

const responder = async (pedido: PedidoDePrecos) => ({
  data_base: pedido.data_base, fontes: pedido.fontes ?? ["tabela_propria", "fornecedor"], pode_ver_precos: true, linhas: pedido.linhas.map(() => LINHA),
});

test("preços: repassa data-base, fontes e SINAPI; código numérico segue também como código SINAPI", async () => {
  const { adaptador, chamadas } = porta(responder);
  const r = await adaptador.resolver(ATOR, ORCAMENTISTA, {
    data_base: "2026-01-15", fontes: ["sinapi", "tabela_propria"], sinapi: { uf: "MT", regime: "desonerado" },
    linhas: [{ codigo: "CONCRETO-TESTE", descricao: "Concreto", unidade: "m³" }, { codigo: "00123", descricao: "Areia", unidade: "m³" }],
  });
  assert.deepEqual(chamadas, [{ empresa: EMPRESA_A, pedido: {
    data_base: "2026-01-15", fontes: ["sinapi", "tabela_propria"], sinapi: { uf: "MT", regime: "desonerado" }, linhas: [
      { codigo: "CONCRETO-TESTE", descricao: "Concreto", unidade: "m³", codigo_sinapi: null },
      { codigo: "00123", descricao: "Areia", unidade: "m³", codigo_sinapi: "00123" },
    ],
  } }]);
  assert.deepEqual(r.linhas[0], {
    situacao: "precificado", motivo: "codigo_unidade", detalhe: "tabela própria: vigência de 2026-01-01.", preco_unitario: "300.00",
    fonte: "tabela_propria", vigente_desde: "2026-01-01",
  });
  assert.deepEqual([r.fontes, r.pode_ver_precos], [["sinapi", "tabela_propria"], true]);
});

test("preços: sem fontes no pedido, o acervo aplica a política padrão", async () => {
  const { adaptador, chamadas } = porta(responder);
  const r = await adaptador.resolver(ATOR, ORCAMENTISTA, { data_base: "2026-01-15", linhas: [{ codigo: "X", descricao: "X", unidade: "un" }] });
  assert.equal("fontes" in chamadas[0].pedido, false);
  assert.deepEqual(r.fontes, ["tabela_propria", "fornecedor"]);
});

test("preços: 503 vira PrecosIndisponiveis; 403 só vira PrecosSemPermissao sem orcamento:criar; o resto passa", async () => {
  await assert.rejects(porta(async () => { throw new ErroAcesso(503, "fora"); }).adaptador.resolver(ATOR, ORCAMENTISTA, {
    data_base: "2026-01-15", linhas: [],
  }), PrecosIndisponiveis);
  const proibido = new ErroAcesso(403, "Sem permissão");
  const { adaptador } = porta(async () => { throw proibido; });
  const pedido = { data_base: "2026-01-15", linhas: [{ codigo: "X", descricao: "X", unidade: "un" }] };
  await assert.rejects(adaptador.resolver(ATOR, ENGENHEIRO, pedido), PrecosSemPermissao);
  await assert.rejects(adaptador.resolver(ATOR, ORCAMENTISTA, pedido), (erro) => erro === proibido);
});

test("preços: mais de 1000 linhas vão em pedidos de até 1000, na mesma ordem", async () => {
  const { adaptador, chamadas } = porta(async (pedido) => ({
    data_base: pedido.data_base, fontes: ["tabela_propria", "fornecedor"], pode_ver_precos: true,
    linhas: pedido.linhas.map(({ codigo }) => ({ ...LINHA, detalhe: codigo })),
  }));
  const linhas = Array.from({ length: 1001 }, (_, i) => ({ codigo: `L${i}`, descricao: `L${i}`, unidade: "un" }));
  const r = await adaptador.resolver(ATOR, ORCAMENTISTA, { data_base: "2026-01-15", linhas });
  assert.deepEqual(chamadas.map(({ pedido }) => pedido.linhas.length), [1000, 1]);
  assert.deepEqual([r.linhas.length, r.linhas[1000].detalhe], [1001, "L1000"]);
});
