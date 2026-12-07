import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AVISO_PRECO, BUSCAR_ITENS, MONTAR_BUSCA, PyFloat, type ContextoTecnico } from "../domain/assistente";
import { FERRAMENTAS_DE_CALCULO, OBRAS_PARECIDAS } from "../domain/ferramentas";
import { HABILIDADES } from "../domain/habilidades";
import {
  BuscaIndisponivel, IaErro, RankingIndisponivel, RankingNaoFinito, lacunasDasChaves, type Chaves, type ObraReferencia,
} from "../domain/planejamento";
import {
  ATOR, CandidatosFalsos, DadosFalsos, EMPRESA_A, EMPRESA_B, ItensFalsos, ModeloFalso, RankingFalso, validarChavesFalso, SEGREDO,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const PASTA_FIXTURES = "../docs/api/fixtures";
type Fixture = {
  pedido: Record<string, string | number | null>;
  candidatos: (ObraReferencia & { id_fixture: string })[];
  esperado: {
    ordem: string[];
    resultados: { id_fixture: string; nota: number; diferencas: { campo: string; diferenca_pct: number }[]; ausentes: string[] }[];
  };
};

const fixtures = readdirSync(PASTA_FIXTURES).filter((nome) => /^ranking-.*\.json$/.test(nome)).sort()
  .map((nome) => ({ nome, caso: JSON.parse(readFileSync(join(PASTA_FIXTURES, nome), "utf8")) as Fixture }));

const PERMISSOES = { [EMPRESA_A]: ["obra:ver", "projeto:ver", "insumo:ver"], [EMPRESA_B]: ["obra:ver"] };
const VAZIAS: Omit<Chaves, "tipologia"> = { area: null, capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: null };
const A = { empresa: EMPRESA_A, permissoes: PERMISSOES[EMPRESA_A] };
const B = { empresa: EMPRESA_B, permissoes: PERMISSOES[EMPRESA_B] };

function chavesDe(pedido: Fixture["pedido"]): Chaves {
  const chaves = { ...VAZIAS, tipologia: String(pedido.tipologia) } as Chaves;
  for (const campo of ["area", "capacidade", "comprimento", "largura", "altura"] as const) {
    if (pedido[campo] !== null && pedido[campo] !== undefined) chaves[campo] = String(pedido[campo]);
  }
  chaves.fundacao = (pedido.fundacao as string | null) ?? null;
  chaves.uf = (pedido.uf as string | null) ?? null;
  return chaves;
}

function semFixture(candidato: Fixture["candidatos"][number]): ObraReferencia {
  const obra: Partial<typeof candidato> = { ...candidato };
  delete obra.id_fixture;
  return obra as ObraReferencia;
}

function montar(obras: (ObraReferencia & { empresa: string })[], tecnico = new Map<number, ContextoTecnico>()) {
  const dados = new DadosFalsos(obras, PERMISSOES, tecnico);
  const candidatos = new CandidatosFalsos({
    [EMPRESA_A]: obras.filter((o) => o.empresa === EMPRESA_A).map((o) => o.id),
    [EMPRESA_B]: obras.filter((o) => o.empresa === EMPRESA_B).map((o) => o.id),
  });
  const ranking = new RankingFalso();
  const modelo = new ModeloFalso();
  const itens = new ItensFalsos();
  const avisos: string[] = [];
  const servico = new PlanejamentoService({
    dados, candidatos, ranking, modelo, itens, validarChaves: validarChavesFalso, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO,
    avisar: (m) => avisos.push(m),
  });
  return { dados, candidatos, ranking, modelo, itens, servico, avisos };
}

for (const { nome, caso } of fixtures) {
  test(`paridade com o caso congelado ${nome}`, async () => {
    const obras = caso.candidatos.map((c) => ({ ...semFixture(c), empresa: EMPRESA_A }));
    const { servico, ranking, dados } = montar(obras);
    const porFixture = new Map(caso.candidatos.map((c) => [c.id_fixture, String(c.id)]));
    ranking.responder = () => caso.esperado.resultados.map((r) => ({
      id: porFixture.get(r.id_fixture) as string, similaridade: r.nota, comparados: r.diferencas, ausentes: r.ausentes,
    }));
    const chaves = chavesDe(caso.pedido);
    const resposta = await servico.semelhantes(ATOR, A, chaves);

    if (!caso.candidatos.length) {
      assert.deepEqual(resposta, {
        semelhantes: [], fator_faixa: null, base: "minhas", fontes_indisponiveis: [], lacunas: lacunasDasChaves(chaves),
      });
      assert.equal(ranking.chamadas.length, 0);
      return;
    }
    const [chamada] = ranking.chamadas;
    assert.deepEqual(chamada.chaves, {
      tipologia: caso.pedido.tipologia, area: caso.pedido.area, capacidade: caso.pedido.capacidade,
      comprimento: caso.pedido.comprimento, largura: caso.pedido.largura, altura: caso.pedido.altura,
      fundacao: caso.pedido.fundacao, uf: caso.pedido.uf,
    });
    const ordemDoBanco = (await dados.referencias(ATOR, A, obras.map((o) => o.id))).map((o) => String(o.id));
    assert.deepEqual(chamada.candidatos.map((c) => c.id), ordemDoBanco);
    for (const candidato of chamada.candidatos) {
      const obra = obras.find((o) => String(o.id) === candidato.id) as ObraReferencia;
      assert.deepEqual(candidato, {
        id: String(obra.id), tipologia: obra.tipologia,
        area: obra.area_m2 === null ? null : Number(obra.area_m2),
        capacidade: obra.capacidade === null ? null : Number(obra.capacidade),
        comprimento: obra.comprimento === null ? null : Number(obra.comprimento),
        largura: obra.largura === null ? null : Number(obra.largura),
        altura: obra.altura === null ? null : Number(obra.altura),
        fundacao: obra.fundacao, uf: obra.uf,
      });
    }

    const porId = new Map<number | null, string>(caso.candidatos.map((c) => [c.id, c.id_fixture]));
    assert.deepEqual(resposta.semelhantes.map((s) => porId.get(s.obra.id)), caso.esperado.ordem);
    assert.deepEqual(resposta.semelhantes.map((s) => ({
      id_fixture: porId.get(s.obra.id), nota: s.similaridade, diferencas: s.comparados, ausentes: s.ausentes,
    })), caso.esperado.resultados);
    for (const s of resposta.semelhantes) {
      assert.deepEqual(s.obra, semFixture(caso.candidatos.find((c) => c.id === s.obra.id) as Fixture["candidatos"][number]));
      assert.deepEqual(Object.keys(s), ["obra", "similaridade", "comparados", "ausentes", "origem", "modelo_versao_id"]);
    }
    assert.deepEqual(Object.keys(resposta), ["semelhantes", "fator_faixa", "base", "fontes_indisponiveis", "lacunas"]);
  });
}

const obra = (id: number, empresa: string, extra: Partial<ObraReferencia> = {}): ObraReferencia & { empresa: string } => ({
  id, nome: `Obra ${id}`, tipologia: "Galpão industrial", cidade: null, uf: "SP", ano: null, area_m2: "1000.00", status: "aprovado",
  comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, empresa, ...extra,
});

test("medidas zeradas ou ausentes não entram no pré-filtro e a faixa volta na resposta", async () => {
  const { servico, candidatos } = montar([obra(1, EMPRESA_A)]);
  candidatos.fator = 1.5;
  const r = await servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão", area: "4800.0", altura: "0", largura: "0.00" });
  assert.deepEqual(candidatos.chamadas, [{ empresa: EMPRESA_A, tipologia: "Galpão", medidas: { area: 4800 } }]);
  assert.equal(r.fator_faixa, 1.5);
});

test("isolamento: id de outra empresa vindo do índice não chega ao ranking nem à resposta", async () => {
  const { servico, candidatos, ranking } = montar([obra(1, EMPRESA_A), obra(2, EMPRESA_B)]);
  Object.assign(candidatos, { porEmpresa: { [EMPRESA_A]: [1, 2], [EMPRESA_B]: [2] } });
  ranking.responder = (_, lista) => lista.map((c) => ({ id: c.id, similaridade: 90, comparados: [], ausentes: [] }));
  const deA = await servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" });
  assert.deepEqual(ranking.chamadas[0].candidatos.map((c) => c.id), ["1"]);
  assert.deepEqual(deA.semelhantes.map((s) => s.obra.id), [1]);
  const deB = await servico.semelhantes(ATOR, B, { ...VAZIAS, tipologia: "Galpão" });
  assert.deepEqual(deB.semelhantes.map((s) => s.obra.id), [2]);

  ranking.responder = () => [{ id: "2", similaridade: 90, comparados: [], ausentes: [] }];
  await assert.rejects(servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" }), RankingIndisponivel);
});

test("ranking vazio é lista vazia; ranking fora do ar é erro, nunca lista vazia", async () => {
  const { servico, ranking, candidatos } = montar([obra(1, EMPRESA_A)]);
  assert.deepEqual(await servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" }), {
    semelhantes: [], fator_faixa: null, base: "minhas", fontes_indisponiveis: [],
    lacunas: ["area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"],
  });
  ranking.falha = "indisponivel";
  await assert.rejects(servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" }), RankingIndisponivel);
  ranking.falha = "nao-finito";
  await assert.rejects(servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" }), RankingNaoFinito);
  candidatos.indisponivel = true;
  await assert.rejects(servico.semelhantes(ATOR, A, { ...VAZIAS, tipologia: "Galpão" }), BuscaIndisponivel);
});

test("acesso exige obra:ver na empresa ativa", async () => {
  const { servico } = montar([]);
  assert.deepEqual(await servico.acessar(ATOR, EMPRESA_B), B);
  await assert.rejects(servico.acessar(ATOR, "cccccccc-cccc-4ccc-8ccc-cccccccccccc"), ErroAcesso);
});

const usoMontar = (input: unknown) => ({
  mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t0", name: "montar_busca", input } }] }, parada: "tool_use",
});

test("assistente: entendimento, chaves, ferramenta de itens, trava de preço e lista do ranking", async () => {
  const tecnico = new Map<number, ContextoTecnico>([[1, {
    indicadores: { "Concreto orçado (m³)": { valor: new PyFloat(1200), origem: "hist.xlsx · Geral · linha 4" } },
    armazens: [],
  }]]);
  const { servico, modelo, ranking, itens } = montar([obra(1, EMPRESA_A, { ano: 2020 }), obra(2, EMPRESA_B, { tipologia: "Silo" })], tecnico);
  ranking.responder = (_, lista) => lista.map((c) => ({
    id: c.id, similaridade: 80, comparados: [{ campo: "Área construída", diferenca_pct: 0 }], ausentes: ["Tipo de fundação"],
  }));
  modelo.respostas.push(
    usoMontar({ entendimento: "  Galpão de mil metros  ", tipologia: "Galpão industrial", area: 1000, uf: " sp ", fundacao: "", altura: -1 }),
    {
      mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "buscar_itens_orcados", input: { texto: " concreto ", quantidade: "100" } } },
        { toolUse: { toolUseId: "t2", name: "outra", input: {} } }] },
      parada: "tool_use",
    },
    { mensagem: { role: "assistant", content: [{ text: "### Referências\nObra 1 custou R$ 5\n### Dicas\nConfira o concreto" }] }, parada: "end_turn" },
  );

  const r = await servico.assistente(ATOR, A, "Quero um galpão de 1000 m² em SP");

  assert.deepEqual(Object.keys(r), ["semelhantes", "fator_faixa", "entendimento", "chaves", "resposta", "modelo", "campos", "pendencias", "pedido",
    "base", "fontes_indisponiveis", "lacunas"]);
  assert.equal(r.entendimento, "Galpão de mil metros");
  assert.deepEqual(r.chaves, { ...VAZIAS, tipologia: "Galpão industrial", area: "1000", uf: "SP" });
  assert.equal(r.resposta, `### Referências\n${AVISO_PRECO}\n### Dicas\nConfira o concreto`);
  assert.equal(r.modelo, "modelo-teste");
  assert.deepEqual(r.semelhantes.map((s) => s.obra.id), [1]);

  const [primeira, segunda, terceira] = modelo.chamadas;
  assert.equal(primeira.sistema, `${HABILIDADES}\n\n# Contexto desta empresa\n\nTipologias já cadastradas: Galpão industrial.`);
  assert.deepEqual(primeira.ferramentas, [MONTAR_BUSCA]);
  assert.deepEqual(primeira.opcoes, { forcar: "montar_busca", maxTokens: 500 });
  assert.deepEqual(primeira.mensagens, [{ role: "user", content: [{ text: "Quero um galpão de 1000 m² em SP" }] }]);

  assert.deepEqual(segunda.ferramentas, [OBRAS_PARECIDAS, BUSCAR_ITENS, ...FERRAMENTAS_DE_CALCULO]);
  assert.deepEqual(segunda.opcoes, { maxTokens: 1500 });
  const prompt = (segunda.mensagens[0].content[0] as { text: string }).text;
  assert.ok(prompt.startsWith("Resultado da busca na base da empresa (JSON abaixo)."));
  assert.ok(prompt.endsWith('\n\n{"pedido": "Quero um galpão de 1000 m² em SP", "chaves_da_busca": {"tipologia": "Galpão industrial", '
    + '"area": "1000", "uf": "SP"}, "faixa_usada": null, "obras_semelhantes": [{"nome": "Obra 1", "tipologia": "Galpão industrial", '
    + '"cidade": null, "uf": "SP", "ano": 2020, "area_m2": "1000.00", "comprimento": null, "largura": null, "altura": null, '
    + '"capacidade": null, "fundacao": null, "similaridade_pct": 80, "campos_sem_dado": ["Tipo de fundação"], '
    + '"historico_tecnico": {"indicadores": {"Concreto orçado (m³)": {"valor": 1200.0, "origem": "hist.xlsx · Geral · linha 4"}}, '
    + '"armazens": []}}]}'), prompt);

  assert.deepEqual(itens.chamadas, [{ acesso: A, parametros: { texto: "concreto", limite: 10, quantidade: 100 } }]);
  assert.deepEqual(terceira.mensagens.at(-1), {
    role: "user",
    content: [
      { toolResult: { toolUseId: "t1", content: [{ json: {
        itens: [{ descricao: "Concreto fck 30", unidade: "m³", quantidade: 120.5, obra: "Obra 1", arquivo: "orc.xlsx" }],
        faixa_de_quantidade: 1.5, fornecedores_encontrados: null,
      } }] } },
      { toolResult: { toolUseId: "t2", content: [{ json: { erro: "ferramenta desconhecida" } }], status: "error" } },
    ],
  });
});

test("assistente: sem projeto:ver não oferece itens e fornecedor exige insumo:ver", async () => {
  const { servico, modelo, itens } = montar([]);
  modelo.respostas.push(usoMontar({ tipologia: "Silo" }), { mensagem: { role: "assistant", content: [{ text: "ok" }] }, parada: "end_turn" });
  const r = await servico.assistente(ATOR, B, "silo metálico");
  assert.deepEqual(modelo.chamadas[1].ferramentas, [OBRAS_PARECIDAS, ...FERRAMENTAS_DE_CALCULO]);
  assert.equal(r.entendimento, "silo metálico");
  assert.equal(r.resposta, "ok");

  const semInsumo = { empresa: EMPRESA_A, permissoes: ["obra:ver", "projeto:ver"] };
  modelo.respostas.push(
    usoMontar({ tipologia: "Silo" }),
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "f", name: "buscar_itens_orcados", input: { texto: "aço", fornecedor: "Gerdau" } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "v", name: "buscar_itens_orcados", input: { texto: "  " } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "fim" }] }, parada: "end_turn" },
  );
  await servico.assistente(ATOR, semInsumo, "silo");
  const retornos = modelo.chamadas.slice(4).map((c) => c.mensagens.at(-1)?.content[0]);
  assert.deepEqual(retornos, [
    { toolResult: { toolUseId: "f", content: [{ json: { erro: "sem permissão para filtrar por fornecedor" } }], status: "error" } },
    { toolResult: { toolUseId: "v", content: [{ json: { erro: "informe o texto" } }], status: "error" } },
  ]);
  assert.equal(itens.chamadas.length, 0);
});

test("assistente: Bedrock fora do ar no entendimento é erro; depois dele, a lista continua com resposta nula", async () => {
  const { servico, modelo, ranking, itens, avisos } = montar([obra(1, EMPRESA_A)]);
  ranking.responder = (_, lista) => lista.map((c) => ({ id: c.id, similaridade: 70, comparados: [], ausentes: [] }));
  await assert.rejects(servico.assistente(ATOR, A, "galpão"), IaErro);
  assert.equal(ranking.chamadas.length, 0);

  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }));
  const semComentario = await servico.assistente(ATOR, A, "galpão");
  assert.equal(semComentario.resposta, null);
  assert.deepEqual(semComentario.semelhantes.map((s) => s.obra.id), [1]);
  assert.deepEqual(avisos, ["Assistente sem descrição: IaErro"]);

  itens.indisponivel = true;
  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }),
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "i", name: "buscar_itens_orcados", input: { texto: "aço" } } }] }, parada: "tool_use" });
  assert.equal((await servico.assistente(ATOR, A, "galpão")).resposta, null);

  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }), { mensagem: { role: "assistant", content: [{ text: "  " }] }, parada: "end_turn" });
  assert.equal((await servico.assistente(ATOR, A, "galpão")).resposta, null);
});

test("assistente: modelo que só pede ferramenta até acabar as rodadas deixa a resposta nula", async () => {
  const { servico, modelo } = montar([]);
  const usoItens = { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "i", name: "buscar_itens_orcados", input: { texto: "aço" } } }] }, parada: "tool_use" };
  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }), ...Array.from({ length: 7 }, () => usoItens));
  const r = await servico.assistente(ATOR, A, "galpão");
  assert.equal(r.resposta, null);
  assert.equal(modelo.chamadas.length, 8);
});

test("assistente: falha do ranking e da busca no passo 2 são erros explícitos", async () => {
  const { servico, modelo, ranking, candidatos } = montar([obra(1, EMPRESA_A)]);
  ranking.falha = "indisponivel";
  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }));
  await assert.rejects(servico.assistente(ATOR, A, "galpão"), RankingIndisponivel);
  candidatos.indisponivel = true;
  modelo.respostas.push(usoMontar({ tipologia: "Galpão" }));
  await assert.rejects(servico.assistente(ATOR, A, "galpão"), BuscaIndisponivel);
});
