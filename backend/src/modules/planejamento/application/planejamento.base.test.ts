import assert from "node:assert/strict";
import { test } from "node:test";
import { ErroAcesso } from "../../empresa/domain/acesso";
import {
  BuscaIndisponivel, ComumSemPermissao, MENSAGEM_COMUM_SEM_PERMISSAO, MENSAGEM_FONTE, MINIMO_REFERENCIAS, type Chaves, type ModeloComum, type ObraReferencia,
} from "../domain/planejamento";
import {
  ATOR, CandidatosFalsos, CatalogoFalso, DadosFalsos, EMPRESA_A, EMPRESA_B, ModeloFalso, RankingFalso, SEGREDO, validarChavesFalso,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const EMPRESA_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PERMISSOES = { [EMPRESA_A]: ["obra:ver"], [EMPRESA_B]: ["obra:ver"], [EMPRESA_C]: ["obra:ver"] };
const acesso = (empresa: string) => ({ empresa, permissoes: ["obra:ver"] });
const CHAVES: Chaves = {
  tipologia: "Galpão", area: "1000", capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: "MT",
};

const obra = (id: number, empresa: string): ObraReferencia & { empresa: string } => ({
  id, nome: `Obra ${id}`, tipologia: "Galpão", cidade: null, uf: "MT", ano: 2020, area_m2: "1000", status: "aprovado",
  comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, empresa,
});
const MODELO: ModeloComum = {
  modelo_versao_id: 7, titulo: "Galpão-modelo de teste", tipologia: "Galpão", uf: "MT", area_m2: "1000.0000", estado: "publicada",
};

function montar(obras = [obra(1, EMPRESA_A), obra(2, EMPRESA_A), obra(3, EMPRESA_B)], modelos = [MODELO]) {
  const dados = new DadosFalsos(obras, PERMISSOES);
  const porEmpresa: Record<string, number[]> = {};
  for (const o of obras) (porEmpresa[o.empresa] ??= []).push(o.id);
  const candidatos = new CandidatosFalsos(porEmpresa);
  const catalogo = new CatalogoFalso(modelos);
  const ranking = new RankingFalso((_, lista) => lista.map((c, i) => ({ id: c.id, similaridade: 90 - i, comparados: [], ausentes: [] })));
  const modelo = new ModeloFalso();
  const servico = new PlanejamentoService({
    dados, candidatos, catalogo, ranking, modelo, validarChaves: validarChavesFalso, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO,
  });
  return { servico, candidatos, catalogo, ranking, modelo };
}

const resumo = (r: Awaited<ReturnType<PlanejamentoService["semelhantes"]>>) =>
  r.semelhantes.map((s) => [s.origem, s.obra.id, s.modelo_versao_id]);

test("base minhas é o padrão e não consulta o catálogo", async () => {
  const { servico, catalogo } = montar();
  const r = await servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES);
  assert.deepEqual(resumo(r), [["privada", 1, null], ["privada", 2, null]]);
  assert.deepEqual([r.base, r.fontes_indisponiveis, catalogo.chamadas.length], ["minhas", [], 0]);
});

test("base comum: só o catálogo, igual para A, B e a empresa vazia C; nome e campos vêm do modelo", async () => {
  const { servico, candidatos, ranking } = montar();
  for (const empresa of [EMPRESA_A, EMPRESA_B, EMPRESA_C]) {
    const r = await servico.semelhantes(ATOR, acesso(empresa), CHAVES, "comum");
    assert.deepEqual(resumo(r), [["comum", null, 7]]);
    assert.deepEqual(r.semelhantes[0].obra, {
      id: null, nome: "Galpão-modelo de teste", tipologia: "Galpão", cidade: null, uf: "MT", ano: null, area_m2: "1000.0000",
      status: "publicada", comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null,
    });
    assert.deepEqual([r.base, r.fator_faixa, r.fontes_indisponiveis], ["comum", null, []]);
  }
  assert.equal(candidatos.chamadas.length, 0, "a base comum não usa o índice privado");
  assert.deepEqual(ranking.chamadas[0].candidatos, [{
    id: "comum:7", tipologia: "Galpão", area: 1000, capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: "MT",
  }]);
});

test("base ambas: privadas primeiro, catálogo completa até o mínimo; A nunca recebe obra de B", async () => {
  const { servico, catalogo } = montar();
  const deA = await servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.deepEqual(resumo(deA), [["privada", 1, null], ["privada", 2, null], ["comum", null, 7]]);
  const deB = await servico.semelhantes(ATOR, acesso(EMPRESA_B), CHAVES, "ambas");
  assert.deepEqual(resumo(deB), [["privada", 3, null], ["comum", null, 7]]);
  const deC = await servico.semelhantes(ATOR, acesso(EMPRESA_C), CHAVES, "ambas");
  assert.deepEqual(resumo(deC), [["comum", null, 7]], "empresa vazia recebe o modelo");
  assert.deepEqual(catalogo.chamadas.map(({ empresa }) => empresa), [EMPRESA_A, EMPRESA_B, EMPRESA_C]);
});

test("base ambas: com privadas suficientes o catálogo não entra", async () => {
  const obras = Array.from({ length: MINIMO_REFERENCIAS }, (_, i) => obra(i + 1, EMPRESA_A));
  const { servico, catalogo } = montar(obras);
  const r = await servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.equal(r.semelhantes.length, MINIMO_REFERENCIAS);
  assert.ok(r.semelhantes.every((s) => s.origem === "privada"));
  assert.equal(catalogo.chamadas.length, 0);
});

test("fonte fora do ar em ambas aparece em fontes_indisponiveis, nunca como lista vazia silenciosa", async () => {
  const semCatalogo = montar();
  semCatalogo.catalogo.indisponivel = true;
  const r = await semCatalogo.servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.deepEqual(resumo(r), [["privada", 1, null], ["privada", 2, null]]);
  assert.deepEqual(r.fontes_indisponiveis, [{ fonte: "comum", mensagem: MENSAGEM_FONTE.comum }]);

  const semIndice = montar();
  semIndice.candidatos.indisponivel = true;
  const s = await semIndice.servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.deepEqual(resumo(s), [["comum", null, 7]]);
  assert.deepEqual(s.fontes_indisponiveis, [{ fonte: "privada", mensagem: MENSAGEM_FONTE.privada }]);

  semIndice.catalogo.indisponivel = true;
  await assert.rejects(semIndice.servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas"), BuscaIndisponivel, "as duas fora do ar é 503");
  await assert.rejects(semCatalogo.servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "comum"), BuscaIndisponivel);
  await assert.rejects(semIndice.servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "minhas"), BuscaIndisponivel);
});

test("403 da fonte comum: em ambas vira fonte indisponível; em comum, o 403 volta ao cliente", async () => {
  const proibido = new ErroAcesso(403, "Sem permissão");
  const { servico, catalogo } = montar();
  catalogo.falha = new ComumSemPermissao(proibido);
  const r = await servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.deepEqual(resumo(r), [["privada", 1, null], ["privada", 2, null]]);
  assert.deepEqual(r.fontes_indisponiveis, [{ fonte: "comum", mensagem: MENSAGEM_COMUM_SEM_PERMISSAO }]);
  await assert.rejects(servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "comum"), (erro) => erro === proibido);
});

test("sem catálogo configurado, a base comum é fonte indisponível", async () => {
  const dados = new DadosFalsos([obra(1, EMPRESA_A)], PERMISSOES);
  const servico = new PlanejamentoService({
    dados, candidatos: new CandidatosFalsos({ [EMPRESA_A]: [1] }),
    ranking: new RankingFalso((_, lista) => lista.map((c) => ({ id: c.id, similaridade: 80, comparados: [], ausentes: [] }))),
    modelo: new ModeloFalso(), validarChaves: validarChavesFalso, nomeDoModelo: "m", segredoDaRevisao: SEGREDO,
  });
  const r = await servico.semelhantes(ATOR, acesso(EMPRESA_A), CHAVES, "ambas");
  assert.deepEqual(r.fontes_indisponiveis, [{ fonte: "comum", mensagem: MENSAGEM_FONTE.comum }]);
});

test("nenhuma obra comparável: lista vazia com as lacunas das chaves", async () => {
  const { servico } = montar([], []);
  const r = await servico.semelhantes(ATOR, acesso(EMPRESA_C), { ...CHAVES, area: null, uf: null }, "ambas");
  assert.deepEqual(r.semelhantes, []);
  assert.deepEqual(r.fontes_indisponiveis, []);
  assert.deepEqual(r.lacunas, ["area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"]);
});

test("assistente em ambas: a base vale para a lista e para obras_parecidas, e a IA sabe a origem de cada referência", async () => {
  const { servico, catalogo, modelo } = montar();
  modelo.respostas.push(
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t0", name: "montar_busca", input: { tipologia: "Galpão", uf: "MT" } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "obras_parecidas", input: { tipologia: "Galpão" } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "Referências" }] }, parada: "end_turn" },
  );
  const r = await servico.assistente(ATOR, acesso(EMPRESA_B), "Galpão em MT", [], "ambas");
  assert.deepEqual(r.semelhantes.map((s) => [s.origem, s.obra.id]), [["privada", 3], ["comum", null]]);
  assert.deepEqual([r.base, r.fontes_indisponiveis], ["ambas", []]);
  assert.equal(catalogo.chamadas.length, 2, "lista e ferramenta consultam o catálogo");

  const pedidoDaResposta = JSON.stringify(modelo.chamadas[1].mensagens);
  assert.match(pedidoDaResposta, /base_consultada.*ambas/);
  assert.match(pedidoDaResposta, /base comum.*modelo_versao_id.*7/);
  assert.doesNotMatch(pedidoDaResposta, /Obra 1/, "obra de A não chega à conversa de B");
  const retornoDaFerramenta = JSON.stringify(modelo.chamadas[2].mensagens.at(-1));
  assert.match(retornoDaFerramenta, /base comum/);
});
