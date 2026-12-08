import assert from "node:assert/strict";
import { test } from "node:test";
import { RevisaoInvalida, pedidoDasFontes } from "../domain/pedido";
import { PrecosIndisponiveis } from "../domain/custos";
import { ComposicoesIndisponiveis, type Composicao } from "../domain/servicos";
import {
  ATOR, CandidatosFalsos, ComposicoesFalsas, DadosFalsos, EMPRESA_A, EMPRESA_B, ModeloFalso, PrecosFalsos, RankingFalso, SEGREDO,
  validarChavesFalso,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const ORCAMENTISTA = ["obra:ver", "insumo:ver", "orcamento:criar", "preco:ver"];
const acesso = (empresa: string, permissoes = ORCAMENTISTA) => ({ empresa, permissoes });
const pedido = (empresa = EMPRESA_A) => pedidoDasFontes([{
  origem: { fonte: "pedido" }, texto: "Galpão de 1.000 m², piso de 0,10 m", dados: { area: "1.000 m²", espessura: "0,10 m" },
}], empresa, SEGREDO);

const item = (codigo: string, unidade: string, coeficiente: string, filha: string | null = null) => ({
  tipo: filha ? "servico" as const : "material" as const, codigo, descricao: codigo, unidade, coeficiente, especialidade: null,
  perda_pct: null, perda_inclusa_no_coeficiente: false, composicao_filha_codigo: filha,
});
const composicao = (codigo: string, itens: Composicao["itens"], origem: Composicao["origem"] = "comum"): Composicao => ({
  id: "00000000-0000-4000-8000-000000000001", versao: 1, codigo, descricao: codigo, unidade: "m³", origem, vigente_desde: "2026-01-01", usa_custo: "filhos", itens,
});

function montar(composicoes?: ComposicoesFalsas, precos: PrecosFalsos | null = new PrecosFalsos()) {
  return new PlanejamentoService({
    dados: new DadosFalsos([], {}), candidatos: new CandidatosFalsos({}), ranking: new RankingFalso(), modelo: new ModeloFalso(),
    validarChaves: validarChavesFalso, nomeDoModelo: "m", segredoDaRevisao: SEGREDO, composicoes, precos: precos ?? undefined,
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

const GABARITO = () => new ComposicoesFalsas({ comum: [composicao("PISO", [
  item("CONCRETO", "m³", "1"), { ...item("MO", "h", "0.5"), tipo: "mao_de_obra" as const, especialidade: "concreteiro" },
])] });

test("serviço: cada linha vai ao resolvedor uma vez, com a data-base, as fontes e o SINAPI do pedido; o custo fecha o gabarito", async () => {
  const precos = new PrecosFalsos({ CONCRETO: "300.00", MO: "40.00" });
  const r = await montar(GABARITO(), precos).calcularServicos(ATOR, acesso(EMPRESA_A), {
    ...CORPO(pedido()), fontes: ["sinapi", "tabela_propria"], sinapi: { uf: "mt", regime: "desonerado", mes: "2025-12" },
  });
  assert.deepEqual(precos.chamadas, [{ empresa: EMPRESA_A, pedido: {
    data_base: "2026-01-15", fontes: ["sinapi", "tabela_propria"], sinapi: { uf: "MT", regime: "desonerado", mes: "2025-12" },
    linhas: [{ codigo: "CONCRETO", descricao: "CONCRETO", unidade: "m³" }, { codigo: "MO", descricao: "MO", unidade: "h" }],
  } }]);
  assert.deepEqual([r.servicos[0].custo_direto_conhecido, r.servicos[0].itens_precificados, r.servicos[0].itens_pendentes], ["32000.00", 2, 0]);
  assert.deepEqual(r.fontes_preco, ["sinapi", "tabela_propria"]);
});

test("serviço: sem preco:ver o cálculo segue com fonte, vigência e motivo, e preço, custo e subtotal nulos", async () => {
  const r = await montar(GABARITO(), new PrecosFalsos({ CONCRETO: "300.00", MO: "40.00" }))
    .calcularServicos(ATOR, acesso(EMPRESA_A, ["obra:ver", "insumo:ver", "orcamento:criar"]), CORPO(pedido()));
  const [piso] = r.servicos;
  assert.deepEqual(piso.insumos.map(({ preco_unitario, custo, fonte, vigencia, motivo }) => [preco_unitario, custo, fonte, vigencia, motivo]), [
    [null, null, "tabela_propria", "2026-01-01", "codigo_unidade"], [null, null, "tabela_propria", "2026-01-01", "codigo_unidade"],
  ]);
  assert.deepEqual([piso.custo_direto_conhecido, piso.itens_precificados, piso.itens_pendentes, r.pode_ver_precos], [null, 2, 0, false]);
});

test("serviço: sem orcamento:criar as quantidades saem, as linhas ficam sem_permissao e o serviço traz a pendência", async () => {
  const r = await montar(GABARITO(), new PrecosFalsos({ CONCRETO: "300.00" }))
    .calcularServicos(ATOR, acesso(EMPRESA_A, ["obra:ver", "insumo:ver"]), CORPO(pedido()));
  const [piso] = r.servicos;
  assert.deepEqual(piso.insumos.map(({ quantidade, situacao_preco, preco_unitario }) => [quantidade, situacao_preco, preco_unitario]), [
    ["100.0000", "sem_permissao", null], ["50.0000", "sem_permissao", null],
  ]);
  assert.deepEqual([piso.custo_direto_conhecido, piso.itens_precificados, piso.itens_pendentes], [null, 0, 2]);
  assert.deepEqual(piso.pendencias.map(({ tipo }) => tipo), ["preco_sem_permissao"]);
  assert.equal(r.pode_ver_precos, false);
});

test("serviço: sem insumo:ver vira pendência por serviço e o resolvedor de preços não é chamado", async () => {
  const precos = new PrecosFalsos();
  const r = await montar(GABARITO(), precos).calcularServicos(ATOR, acesso(EMPRESA_A, ["obra:ver", "orcamento:criar"]), {
    ...CORPO(pedido()), servicos: [{ codigo: "PISO", medicao: "area_x_espessura" }, { codigo: "OUTRO", medicao: "verba" }],
  });
  assert.deepEqual(r.servicos.map(({ codigo, pendencias, insumos, custo_direto_conhecido }) =>
    [codigo, pendencias.map(({ tipo, mensagem }) => [tipo, mensagem]), insumos, custo_direto_conhecido]), [
    ["PISO", [["composicao_sem_permissao", "sem permissão para ver composições"]], [], null],
    ["OUTRO", [["composicao_sem_permissao", "sem permissão para ver composições"]], [], null],
  ]);
  assert.equal(precos.chamadas.length, 0);
});

test("serviço: resolvedor de preços fora do ar ou ausente lança PrecosIndisponiveis, nunca linha sem preço", async () => {
  const precos = new PrecosFalsos();
  precos.indisponivel = true;
  await assert.rejects(montar(GABARITO(), precos).calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido())), PrecosIndisponiveis);
  await assert.rejects(montar(GABARITO(), null).calcularServicos(ATOR, acesso(EMPRESA_A), CORPO(pedido())), PrecosIndisponiveis);
});
