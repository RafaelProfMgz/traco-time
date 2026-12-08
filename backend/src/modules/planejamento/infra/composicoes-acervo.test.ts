import assert from "node:assert/strict";
import { test } from "node:test";
import { FONTES_PADRAO, FONTES_PRECO, type AcervoPublico, type Composicao as ComposicaoDoAcervo } from "../../acervo/acervo.module";
import { CODIGO_COMPOSICAO as CODIGO_DO_ACERVO } from "../../acervo/domain/composicao";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { REGIMES as REGIMES_SINAPI, UFS as UFS_SINAPI } from "../../sinapi/sinapi.module";
import { ATOR, EMPRESA_A } from "../application/dobles";
import {
  CODIGO_COMPOSICAO, ComposicoesIndisponiveis, ComposicoesSemPermissao, FONTES_DE_PRECO, FONTES_PADRAO_DE_PRECO, REGIMES, UFS,
} from "../domain/servicos";
import { ComposicoesDoAcervo } from "./composicoes-acervo";

const COM_INSUMO = { empresa: EMPRESA_A, permissoes: ["obra:ver", "insumo:ver"] };
const SEM_INSUMO = { empresa: EMPRESA_A, permissoes: ["obra:ver"] };
const FILTRO = { codigos: ["PISO-TESTE"], data_base: "2026-01-15" };

const PISO: ComposicaoDoAcervo = {
  id: "00000000-0000-4000-8000-000000000011", versao: 2, codigo: "PISO-TESTE", descricao: "Piso de teste", unidade: "m³", origem: "comum",
  vigente_desde: "2026-01-01", usa_custo: "filhos", itens: [],
};

function porta(obter: AcervoPublico["obterComposicoes"]) {
  const chamadas: Parameters<AcervoPublico["obterComposicoes"]>[] = [];
  const adaptador = new ComposicoesDoAcervo({
    obterComposicoes: (...args: Parameters<AcervoPublico["obterComposicoes"]>) => {
      chamadas.push(args);
      return obter(...args);
    },
  } as unknown as AcervoPublico);
  return { adaptador, chamadas };
}

test("composições: chama o acervo com o ator e a empresa do acesso e devolve o id como uuid", async () => {
  const { adaptador, chamadas } = porta(async () => new Map([["PISO-TESTE", PISO]]));
  const achadas = await adaptador.obterComposicoes(ATOR, COM_INSUMO, FILTRO);
  assert.deepEqual(chamadas, [[ATOR, EMPRESA_A, FILTRO]]);
  assert.equal(achadas.get("PISO-TESTE")?.id, "00000000-0000-4000-8000-000000000011");
});

test("composições: 503 do acervo vira ComposicoesIndisponiveis, nunca mapa vazio", async () => {
  const { adaptador } = porta(async () => { throw new ErroAcesso(503, "Serviço temporariamente indisponível"); });
  await assert.rejects(adaptador.obterComposicoes(ATOR, COM_INSUMO, FILTRO), ComposicoesIndisponiveis);
});

test("composições: 403 só vira pendência quando o acesso não tem insumo:ver; outro 403 e outros erros passam", async () => {
  const proibido = new ErroAcesso(403, "Sem permissão");
  const { adaptador } = porta(async () => { throw proibido; });
  await assert.rejects(adaptador.obterComposicoes(ATOR, SEM_INSUMO, FILTRO), ComposicoesSemPermissao);
  await assert.rejects(adaptador.obterComposicoes(ATOR, COM_INSUMO, FILTRO), (erro) => erro === proibido);
  const quebrado = new Error("inesperado");
  await assert.rejects(porta(async () => { throw quebrado; }).adaptador.obterComposicoes(ATOR, SEM_INSUMO, FILTRO), (erro) => erro === quebrado);
});

test("composições: mais de 500 códigos vão em pedidos de até 500, como o acervo aceita", async () => {
  const { adaptador, chamadas } = porta(async (_, __, pedido) => new Map(pedido.codigos.map((codigo) => [codigo, { ...PISO, codigo }])));
  const codigos = Array.from({ length: 501 }, (_, i) => `C${i}`);
  const achadas = await adaptador.obterComposicoes(ATOR, COM_INSUMO, { codigos, data_base: "2026-01-15" });
  assert.deepEqual(chamadas.map(([, , pedido]) => pedido.codigos.length), [500, 1]);
  assert.equal(achadas.size, 501);
});

test("regras espelhadas: código de composição, fontes de preço, UFs e regimes iguais aos do acervo e do SINAPI", () => {
  assert.equal(CODIGO_COMPOSICAO.source, CODIGO_DO_ACERVO.source);
  assert.deepEqual([...FONTES_DE_PRECO], [...FONTES_PRECO]);
  assert.deepEqual([...FONTES_PADRAO_DE_PRECO], [...FONTES_PADRAO]);
  assert.deepEqual([...UFS], [...UFS_SINAPI]);
  assert.deepEqual([...REGIMES], [...REGIMES_SINAPI]);
});
