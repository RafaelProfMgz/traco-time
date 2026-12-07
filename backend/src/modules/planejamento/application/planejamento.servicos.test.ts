import assert from "node:assert/strict";
import { test } from "node:test";
import { RevisaoInvalida, pedidoDasFontes } from "../domain/pedido";
import { ComposicoesIndisponiveis, type Composicao } from "../domain/servicos";
import {
  ATOR, CandidatosFalsos, ComposicoesFalsas, DadosFalsos, EMPRESA_A, EMPRESA_B, ModeloFalso, RankingFalso, SEGREDO, validarChavesFalso,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const acesso = (empresa: string) => ({ empresa, permissoes: ["obra:ver"] });
const pedido = (empresa = EMPRESA_A) => pedidoDasFontes([{
  origem: { fonte: "pedido" }, texto: "Galpão de 1.000 m², piso de 0,10 m", dados: { area: "1.000 m²", espessura: "0,10 m" },
}], empresa, SEGREDO);

const item = (codigo: string, unidade: string, coeficiente: string, filha: string | null = null) => ({
  tipo: filha ? "servico" as const : "material" as const, codigo, descricao: codigo, unidade, coeficiente, especialidade: null,
  perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: filha,
});
const composicao = (codigo: string, itens: Composicao["itens"], origem: Composicao["origem"] = "comum"): Composicao => ({
  id: 1, versao: 1, codigo, descricao: codigo, unidade: "m³", origem, vigente_desde: "2026-01-01", usa_custo: "filhos", itens,
});

function montar(composicoes?: ComposicoesFalsas) {
  return new PlanejamentoService({
    dados: new DadosFalsos([], {}), candidatos: new CandidatosFalsos({}), ranking: new RankingFalso(), modelo: new ModeloFalso(),
    validarChaves: validarChavesFalso, nomeDoModelo: "m", segredoDaRevisao: SEGREDO, composicoes,
  });
}

const CORPO = (revisao: unknown) => ({ revisao, data_base: "2026-01-15", servicos: [{ codigo: "PISO", medicao: "area_x_espessura" }] });

test("serviço: busca as composições na empresa ativa, um nível de filhas por vez, e cada código uma vez só", async () => {
  const porta = new ComposicoesFalsas({
    comum: [
      composicao("PISO", [item("CONCRETO", "m³", "1"), item("FORMA", "m³", "1", "FORMA"), item("FORMA2", "m³", "1", "FORMA")]),
      composicao("FORMA", [item("TABUA", "m³", "0.1"), item("PREGO", "m³", "0.01", "PREGO")]),
    ],
    [EMPRESA_A]: [composicao("PREGO", [item("PREGO-KG", "m³", "2")], "empresa")],
  });
  const r = await montar(porta).calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido()));
  assert.deepEqual(porta.chamadas.map(({ empresa, filtro }) => [empresa, filtro.codigos, filtro.data_base]), [
    [EMPRESA_A, ["PISO"], "2026-01-15"], [EMPRESA_A, ["FORMA"], "2026-01-15"], [EMPRESA_A, ["PREGO"], "2026-01-15"],
  ]);
  assert.deepEqual(r.servicos[0].insumos.map(({ codigo, quantidade }) => [codigo, quantidade]), [
    ["CONCRETO", "100.0000"], ["TABUA", "20.0000"], ["PREGO-KG", "4.0000"],
  ]);
});

test("serviço: a composição privada de A não aparece para B; a falta vira pendência", async () => {
  const porta = new ComposicoesFalsas({ [EMPRESA_A]: [composicao("PISO", [item("CONCRETO", "m³", "1")], "empresa")] });
  const r = await montar(porta).calcularServicos(ATOR, acesso(EMPRESA_B), CORPO(pedido(EMPRESA_B)));
  assert.deepEqual(r.servicos[0].pendencias.map(({ tipo }) => tipo), ["composicao_ausente"]);
  assert.deepEqual(porta.chamadas.map(({ empresa }) => empresa), [EMPRESA_B]);
});

test("serviço: porta fora do ar ou ausente lança ComposicoesIndisponiveis, nunca resultado vazio", async () => {
  const porta = new ComposicoesFalsas();
  porta.indisponivel = true;
  await assert.rejects(montar(porta).calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido())), ComposicoesIndisponiveis);
  await assert.rejects(montar().calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido())), ComposicoesIndisponiveis);
});

test("serviço: revisão de outra empresa não confere e não chega às composições", async () => {
  const porta = new ComposicoesFalsas();
  await assert.rejects(
    montar(porta).calcularServicos(ATOR, acesso(EMPRESA_B), CORPO(pedido(EMPRESA_A))),
    (erro) => erro instanceof RevisaoInvalida && erro.loc.join(".") === "body.revisao.revisao_id",
  );
  assert.equal(porta.chamadas.length, 0);
});

test("serviço: repetir a solicitação dá o mesmo geracao_id e o mesmo resultado", async () => {
  const servico = montar(new ComposicoesFalsas({ comum: [composicao("PISO", [item("CONCRETO", "m³", "1")])] }));
  const primeira = await servico.calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido()));
  const segunda = await servico.calcularServicos(ATOR, acesso(EMPRESA_A), structuredClone(CORPO(pedido())));
  assert.deepEqual(segunda, primeira);
});
