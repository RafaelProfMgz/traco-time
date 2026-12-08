import "reflect-metadata";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Module, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { ErroAcesso } from "../../../empresa/domain/acesso";
import { FastApiExceptionFilter, legacyJsonBody, legacyValidation } from "../../../../infra/http/http";
import { ArquivoInvalido, PedidosPublico } from "../../../pedidos/pedidos.module";
import {
  ATOR, AcervoFalso, CandidatosFalsos, ComposicoesFalsas, DadosFalsos, EMPRESA_A, EMPRESA_B, LeitorFalso, ModeloFalso, PrecosFalsos, RankingFalso,
  ReferenciasFalsas, SEGREDO, CatalogoFalso,
} from "../../application/dobles";
import { pedidoDasFontes } from "../../domain/pedido";
import { PlanejamentoService } from "../../application/planejamento.service";
import { AnexoIndisponivel } from "../../domain/ferramentas";
import type { ObraReferencia } from "../../domain/planejamento";
import { ReceberAnexos, PodePlanejar } from "./anexos.http";
import { PlanejamentoController } from "./planejamento.controller";
import { validarChaves } from "./planejamento.dto";

const PERMISSOES = { [EMPRESA_A]: ["obra:ver", "projeto:ver"], [EMPRESA_B]: ["projeto:ver"] };

const obra = (id: number, empresa: string): ObraReferencia & { empresa: string } => ({
  id, nome: `Obra ${id}`, tipologia: "Galpão", cidade: "Cidade", uf: "SP", ano: 2021, area_m2: "1000.00", status: "aprovado",
  comprimento: "50", largura: null, altura: null, capacidade: null, fundacao: "Sapata", arquivo: "orc.xlsx", empresa,
});

const GABARITO = {
  id: "00000000-0000-4000-8000-000000000011", versao: 1, codigo: "PISO-TESTE", descricao: "Concretagem de piso de teste", unidade: "m³", origem: "comum" as const,
  vigente_desde: "2026-01-01", usa_custo: "filhos" as const, itens: [
    { tipo: "material" as const, codigo: "CONCRETO-TESTE", descricao: "Concreto de teste", unidade: "m³", coeficiente: "1.0000", especialidade: null,
      perda_pct: "0", perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null },
    { tipo: "mao_de_obra" as const, codigo: "MO-TESTE", descricao: "Mão de obra de teste", unidade: "h", coeficiente: "0.5000", especialidade: "concreteiro",
      perda_pct: "0", perda_inclusa_no_coeficiente: false, composicao_filha_codigo: null },
  ],
};

async function subir(permissoes: Record<string, string[]> = PERMISSOES) {
  const dados = new DadosFalsos([obra(1, EMPRESA_A), obra(2, EMPRESA_B)], permissoes);
  const candidatos = new CandidatosFalsos({ [EMPRESA_A]: [1], [EMPRESA_B]: [2] });
  const ranking = new RankingFalso((_, lista) => lista.map((c) => ({
    id: c.id, similaridade: 88, comparados: [{ campo: "Área construída", diferenca_pct: -79.16666666666666 }], ausentes: [],
  })));
  const modelo = new ModeloFalso();
  const leitor = new LeitorFalso({ "memorial.pdf": "Galpão de 1000 m²" });
  const catalogo = new CatalogoFalso([{
    modelo_versao_id: 7, titulo: "Galpão-modelo", tipologia: "Galpão", uf: "MT", area_m2: "1000.0000", estado: "publicada",
  }]);
  const composicoes = new ComposicoesFalsas({ comum: [GABARITO] });
  const precos = new PrecosFalsos({ "CONCRETO-TESTE": "300.00", "MO-TESTE": "40.00" });
  const servico = new PlanejamentoService({
    dados, candidatos, ranking, modelo, validarChaves, catalogo, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO, anexos: leitor, acervo: new AcervoFalso(),
    composicoes, precos,
    referenciasDoIndicador: new ReferenciasFalsas([{
      empresa: EMPRESA_A, origem: "privada", obra_id: 1, modelo_versao_id: null, nome: "Obra 1", area_m2: "1000.00",
      itens: [{ descricao: "Piso industrial", unidade: "m³", quantidade: "120.0000" }, { descricao: "Mobilização", unidade: "vb", quantidade: "1" }],
    }]),
  });
  const pedidos = {
    validarNome: (nome: string) => {
      if (!/\.(pdf|xlsx|csv|txt|md)$/i.test(nome)) throw new ArquivoInvalido(`Formato ${nome.slice(nome.lastIndexOf("."))} não aceito.`);
    },
  };

  @Module({
    controllers: [PlanejamentoController],
    providers: [
      {
        provide: EmpresaService,
        useValue: {
          autenticar: async (token?: string) => {
            if (token !== "Bearer valido") throw new ErroAcesso(401, "Não autenticado");
            return ATOR;
          },
        },
      },
      { provide: PlanejamentoService, useValue: servico },
      { provide: PedidosPublico, useValue: pedidos },
      PodePlanejar,
      ReceberAnexos,
    ],
  })
  class Teste {}
  const app = await NestFactory.create<NestExpressApplication>(Teste, { logger: false, abortOnError: false, bodyParser: false });
  legacyJsonBody(app);
  app.useGlobalFilters(new FastApiExceptionFilter());
  app.useGlobalPipes(legacyValidation());
  await app.listen(0, "127.0.0.1");
  const { port } = (app as INestApplication).getHttpServer().address() as AddressInfo;
  const chamar = async (caminho: string, corpo: unknown, cabecalhos: Record<string, string> = { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_A }) => {
    const resposta = await fetch(`http://127.0.0.1:${port}/planejamento/${caminho}`, {
      method: "POST", headers: { "content-type": "application/json", ...cabecalhos }, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
    });
    return { status: resposta.status, corpo: await resposta.json() as unknown, cabecalhos: resposta.headers };
  };
  const chamarMultipart = async (
    formulario: FormData, cabecalhos: Record<string, string> = { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_A },
  ) => {
    const resposta = await fetch(`http://127.0.0.1:${port}/planejamento/assistente`, { method: "POST", headers: cabecalhos, body: formulario });
    return { status: resposta.status, corpo: await resposta.json() as unknown };
  };
  return { app, chamar, chamarMultipart, candidatos, ranking, modelo, leitor, catalogo, composicoes, precos };
}

test("HTTP semelhantes: 200 com a resposta do legado, decimais do pedido convertidos e empresa isolada", async (t) => {
  const { app, chamar, ranking, candidatos } = await subir();
  t.after(() => app.close());
  const ok = await chamar("semelhantes", { tipologia: "Galpão", area: "4800.0", comprimento: 48, uf: "SP", extra: true });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.corpo, {
    semelhantes: [{
      obra: {
        id: 1, nome: "Obra 1", tipologia: "Galpão", cidade: "Cidade", uf: "SP", ano: 2021, area_m2: "1000.00", status: "aprovado",
        comprimento: "50", largura: null, altura: null, capacidade: null, fundacao: "Sapata", arquivo: "orc.xlsx",
      },
      similaridade: 88, comparados: [{ campo: "Área construída", diferenca_pct: -79.16666666666666 }], ausentes: [],
      origem: "privada", modelo_versao_id: null,
    }],
    fator_faixa: null,
    base: "minhas",
    fontes_indisponiveis: [],
    lacunas: ["capacidade", "largura", "altura", "fundacao"],
    revisao_id: null,
  });
  assert.deepEqual(ranking.chamadas[0].chaves, {
    tipologia: "Galpão", area: 4800, capacidade: null, comprimento: 48, largura: null, altura: null, fundacao: null, uf: "SP",
  });
  assert.deepEqual(candidatos.chamadas[0], { empresa: EMPRESA_A, tipologia: "Galpão", medidas: { area: 4800, comprimento: 48 } });
});

test("HTTP semelhantes: 401, 403 antes da validação do corpo, 422 no formato do FastAPI", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const semToken = await chamar("semelhantes", { tipologia: "x" }, {});
  assert.equal(semToken.status, 401);
  assert.equal(semToken.cabecalhos.get("www-authenticate"), "Bearer");

  const semPermissao = await chamar("semelhantes", { area: -1 }, { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_B });
  assert.deepEqual([semPermissao.status, semPermissao.corpo], [403, { detail: "Sem permissão" }]);

  const invalido = await chamar("semelhantes", { area: -1, uf: "sp", fundacao: "" });
  assert.equal(invalido.status, 422);
  assert.deepEqual((invalido.corpo as { detail: { type: string; loc: unknown[] }[] }).detail.map(({ type, loc }) => [type, loc]), [
    ["missing", ["body", "tipologia"]],
    ["greater_than_equal", ["body", "area"]],
    ["string_too_short", ["body", "fundacao"]],
    ["string_pattern_mismatch", ["body", "uf"]],
  ]);
  const naoNumero = await chamar("semelhantes", { tipologia: "Galpão", area: "abc" });
  assert.deepEqual(naoNumero.corpo, { detail: [{ type: "decimal_parsing", loc: ["body", "area"], msg: "Input should be a valid decimal", input: "abc" }] });
});

test("HTTP semelhantes: busca e ranking fora do ar são 503 com detail; saída não finita é 422", async (t) => {
  const { app, chamar, ranking, candidatos } = await subir();
  t.after(() => app.close());
  ranking.falha = "indisponivel";
  assert.deepEqual(Object.values(await chamar("semelhantes", { tipologia: "Galpão" })).slice(0, 2),
    [503, { detail: "Ranking de semelhança temporariamente indisponível" }]);
  ranking.falha = "nao-finito";
  const naoFinito = await chamar("semelhantes", { tipologia: "Galpão", area: "1e-310" });
  assert.deepEqual([naoFinito.status, naoFinito.corpo], [422, { detail: [{
    type: "value_error", loc: ["body"], msg: "Value error, as medidas informadas não produzem uma comparação numérica válida",
    input: { tipologia: "Galpão", area: "1e-310" }, ctx: { error: {} },
  }] }]);
  candidatos.indisponivel = true;
  assert.deepEqual(Object.values(await chamar("semelhantes", { tipologia: "Galpão" })).slice(0, 2),
    [503, { detail: "Busca temporariamente indisponível" }]);
});

test("HTTP assistente: Bedrock fora do ar é 503; pergunta inválida é 422; resposta completa no formato do legado", async (t) => {
  const { app, chamar, modelo } = await subir();
  t.after(() => app.close());
  assert.deepEqual(Object.values(await chamar("assistente", { pergunta: "galpão de 1000 m²" })).slice(0, 2),
    [503, { detail: "Assistente temporariamente indisponível" }]);

  const curta = await chamar("assistente", { pergunta: "ab" });
  assert.deepEqual((curta.corpo as { detail: { type: string }[] }).detail.map(({ type }) => type), ["string_too_short"]);

  modelo.respostas.push(
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "montar_busca",
      input: { entendimento: "Um galpão", tipologia: "Galpão", area: 1000.5, largura: "x", uf: "sp", capacidade: 1e-7 } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "### Referências\nObra 1" }] }, parada: "end_turn" },
  );
  const ok = await chamar("assistente", { pergunta: "galpão de 1000 m²" });
  assert.equal(ok.status, 200);
  const corpo = ok.corpo as Record<string, unknown>;
  assert.deepEqual(Object.keys(corpo), ["semelhantes", "fator_faixa", "entendimento", "chaves", "resposta", "modelo", "campos", "pendencias", "pedido",
    "base", "fontes_indisponiveis", "lacunas"]);
  assert.deepEqual(corpo.campos, {
    tipologia: { valor: "Galpão", unidade: null, origens: [{ fonte: "pedido" }] },
    area: { valor: "1000.5", unidade: "m²", origens: [{ fonte: "pedido" }] },
    capacidade: { valor: "1E-7", unidade: "t", origens: [{ fonte: "pedido" }] },
    uf: { valor: "SP", unidade: null, origens: [{ fonte: "pedido" }] },
  });
  assert.deepEqual(corpo.pendencias, []);
  assert.deepEqual(corpo.chaves, {
    tipologia: "Galpão", area: "1000.5", capacidade: "1E-7", comprimento: null, largura: null, altura: null, fundacao: null, uf: "SP",
  });
  assert.equal(corpo.resposta, "### Referências\nObra 1");
  assert.equal(corpo.modelo, "modelo-teste");
  assert.deepEqual((corpo.semelhantes as { obra: { id: number } }[]).map(({ obra }) => obra.id), [1]);
});

test("HTTP: JSON inválido no corpo é 422 antes da autenticação, como no FastAPI", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const r = await chamar("semelhantes", "{", {});
  assert.equal(r.status, 422);
});

const arquivo = (nome: string, conteudo: BlobPart = "texto") => new File([conteudo], nome);

function formulario(anexos: File[], pergunta: string | null = "galpão de 1000 m²") {
  const dados = new FormData();
  if (pergunta !== null) dados.append("pergunta", pergunta);
  for (const anexo of anexos) dados.append("anexos", anexo);
  return dados;
}

test("HTTP assistente multipart: os anexos são lidos uma vez antes da busca e as chaves trazem a origem", async (t) => {
  const { app, chamarMultipart, modelo, leitor } = await subir();
  t.after(() => app.close());
  modelo.respostas.push(
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "m", name: "montar_busca", input: {
      tipologia: "Galpão", area: 1000, fontes: [{ fonte: "pedido", tipologia: "Galpão", area: 1000 }, { fonte: "anexo 1", area: 1000 }],
    } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "l", name: "ler_anexo", input: { anexo: 1 } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "### Referências\nOk" }] }, parada: "end_turn" },
  );
  const ok = await chamarMultipart(formulario([arquivo("memorial.pdf"), arquivo("lista.csv")]));
  assert.equal(ok.status, 200);
  const corpo = ok.corpo as { resposta: string; campos: Record<string, unknown>; pendencias: { tipo: string }[] };
  assert.equal(corpo.resposta, "### Referências\nOk");
  assert.match((modelo.chamadas[0].mensagens[0].content[0] as { text: string }).text,
    /^galpão de 1000 m²\n\nAnexos do pedido, já lidos\.[\s\S]*<anexo numero="1" nome="memorial\.pdf">\nGalpão de 1000 m²\n<\/anexo>/);
  assert.deepEqual(leitor.lidos, ["memorial.pdf", "lista.csv"]);
  assert.deepEqual(corpo.campos.area, { valor: "1000", unidade: "m²", origens: [{ fonte: "pedido" }, { fonte: "anexo", anexo: 1, nome: "memorial.pdf" }] });
  assert.deepEqual(corpo.pendencias.map(({ tipo }) => tipo), ["leitura"]);
});

test("HTTP assistente multipart: sem texto e sem anexo legível é 422; leitor fora do ar é 503", async (t) => {
  const { app, chamarMultipart, modelo, leitor } = await subir();
  t.after(() => app.close());
  const ilegivel = await chamarMultipart(formulario([arquivo("scan.pdf")], "Pedido nos anexos."));
  assert.deepEqual([ilegivel.status, ilegivel.corpo], [422, {
    detail: "Não há texto legível nos anexos (scan.pdf: o anexo não tem texto legível). Digite o pedido ou envie um arquivo com texto selecionável.",
  }]);
  leitor.falhas.set("memorial.pdf", new AnexoIndisponivel());
  const fora = await chamarMultipart(formulario([arquivo("memorial.pdf")], "Pedido nos anexos."));
  assert.deepEqual([fora.status, fora.corpo], [503, { detail: "Leitura de anexos temporariamente indisponível" }]);
  assert.equal(modelo.chamadas.length, 0);
});

test("HTTP assistente multipart: mais de 3 anexos, formato e tamanho fora do limite são 422 com detail em texto", async (t) => {
  const { app, chamarMultipart, modelo } = await subir();
  t.after(() => app.close());
  const quatro = await chamarMultipart(formulario(["a", "b", "c", "d"].map((n) => arquivo(`${n}.txt`))));
  assert.deepEqual([quatro.status, quatro.corpo], [422, { detail: "Envie no máximo 3 anexos." }]);
  const cinco = await chamarMultipart(formulario(["a", "b", "c", "d", "e"].map((n) => arquivo(`${n}.txt`))));
  assert.deepEqual([cinco.status, cinco.corpo], [422, { detail: "Envie no máximo 3 anexos." }]);
  const formato = await chamarMultipart(formulario([arquivo("virus.exe")]));
  assert.deepEqual([formato.status, formato.corpo], [422, { detail: "Formato .exe não aceito." }]);
  const grande = await chamarMultipart(formulario([arquivo("grande.pdf", new Uint8Array(10 * 1024 * 1024 + 1))]));
  assert.deepEqual([grande.status, grande.corpo], [422, { detail: "Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto." }]);
  const noLimite = await chamarMultipart(formulario([arquivo("exato.pdf", new Uint8Array(10 * 1024 * 1024))]));
  assert.equal(noLimite.status, 503, "10 MB exatos passam do upload; o modelo sem respostas dá 503");
  assert.equal(modelo.chamadas.length, 1);
});

test("HTTP assistente multipart: sem pergunta é 422; sem permissão é 403 antes de ler o arquivo; sem token é 401", async (t) => {
  const { app, chamarMultipart, modelo } = await subir();
  t.after(() => app.close());
  const semPergunta = await chamarMultipart(formulario([arquivo("memorial.pdf")], null));
  assert.equal(semPergunta.status, 422);
  assert.deepEqual((semPergunta.corpo as { detail: { type: string; loc: unknown[] }[] }).detail.map(({ type, loc }) => [type, loc]), [["missing", ["body", "pergunta"]]]);

  const semPermissao = await chamarMultipart(formulario([arquivo("virus.exe")]), { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_B });
  assert.deepEqual([semPermissao.status, semPermissao.corpo], [403, { detail: "Sem permissão" }]);

  const semToken = await chamarMultipart(formulario([arquivo("memorial.pdf")]), {});
  assert.equal(semToken.status, 401);
  assert.equal(modelo.chamadas.length, 0);
});

test("HTTP assistente multipart: arquivo em outro campo é 422 antes de ler o arquivo; o corpo JSON segue valendo", async (t) => {
  const { app, chamar, chamarMultipart, modelo } = await subir();
  t.after(() => app.close());
  for (const campo of ["outro", "pergunta"]) {
    const dados = new FormData();
    dados.append("pergunta", "galpão de 1000 m²");
    dados.append(campo, arquivo("memorial.pdf", new Uint8Array(11 * 1024 * 1024)));
    const r = await chamarMultipart(dados);
    assert.deepEqual([r.status, r.corpo], [422, { detail: "Envie os arquivos no campo anexos." }], campo);
  }
  const junto = formulario([arquivo("memorial.pdf")]);
  junto.append("outro", arquivo("lista.csv"));
  assert.deepEqual((await chamarMultipart(junto)).corpo, { detail: "Envie os arquivos no campo anexos." });
  assert.equal(modelo.chamadas.length, 0);

  assert.equal((await chamar("assistente", { pergunta: "ab" })).status, 422);
});

test("HTTP assistente JSON: sem token é 401 e sem permissão é 403 antes de chamar o modelo", async (t) => {
  const { app, chamar, modelo } = await subir();
  t.after(() => app.close());
  assert.equal((await chamar("assistente", { pergunta: "galpão de 1000 m²" }, {})).status, 401);
  const semPermissao = await chamar("assistente", { pergunta: "galpão de 1000 m²" }, { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_B });
  assert.deepEqual([semPermissao.status, semPermissao.corpo], [403, { detail: "Sem permissão" }]);
  assert.equal(modelo.chamadas.length, 0);
});

test("HTTP pedido/revisar: corrige o pedido do assistente na empresa do contexto; revisão alterada é 422", async (t) => {
  const { app, chamar, modelo } = await subir();
  t.after(() => app.close());
  modelo.respostas.push(
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "montar_busca",
      input: { entendimento: "Um galpão", tipologia: "Galpão", area: 1000, espessura: 0.1 } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "ok" }] }, parada: "end_turn" },
  );
  const assistente = await chamar("assistente", { pergunta: "Galpão de 1.000 m², piso de 10 cm" });
  const pedido = (assistente.corpo as { pedido: Record<string, unknown> & { campos: Record<string, unknown> } }).pedido;
  assert.deepEqual(pedido.campos.espessura, {
    valor_original: "10", unidade_original: "cm", valor: "0.1", unidade: "m", natureza: "declarado",
    origem: { fonte: "pedido", trecho: "Galpão de 1.000 m², piso de 10 cm" },
  });

  const corpo = { revisao: pedido, correcoes: { uf: { valor: "MT" }, espessura: { valor: "0,12", unidade: "m" } }, empresa: EMPRESA_B };
  const ok = await chamar("pedido/revisar", corpo);
  assert.equal(ok.status, 200);
  const revisado = ok.corpo as { pedido: { revisao_anterior: string; revisao_id: string; campos: Record<string, { valor: string } | null> }; invalidados: string[] };
  assert.deepEqual(Object.keys(revisado), ["pedido", "invalidados"]);
  assert.equal(revisado.pedido.revisao_anterior, pedido.revisao_id);
  assert.deepEqual([revisado.pedido.campos.uf?.valor, revisado.pedido.campos.espessura?.valor, revisado.pedido.campos.area?.valor], ["MT", "0.12", "1000"]);
  assert.deepEqual(revisado.invalidados, ["semelhantes", "volume", "precos"]);
  assert.deepEqual((await chamar("pedido/revisar", corpo)).corpo, ok.corpo);

  const alterado = await chamar("pedido/revisar", { revisao: { ...pedido, campos: { ...pedido.campos, uf: null, area: null } } });
  assert.equal(alterado.status, 422);
  assert.deepEqual((alterado.corpo as { detail: { type: string; loc: unknown[] }[] }).detail.map(({ type, loc }) => [type, loc]),
    [["value_error", ["body", "revisao", "revisao_id"]]]);

  const invalido = await chamar("pedido/revisar", { revisao: pedido, correcoes: { area: { valor: "muito" } } });
  assert.deepEqual((invalido.corpo as { detail: { loc: unknown[] }[] }).detail.map(({ loc }) => loc), [["body", "correcoes", "area", "valor"]]);
  assert.equal((await chamar("pedido/revisar", { correcoes: {} })).status, 422);

  const semPermissao = await chamar("pedido/revisar", corpo, { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_B });
  assert.equal(semPermissao.status, 403);
  assert.equal((await chamar("pedido/revisar", corpo, {})).status, 401);
});

test("HTTP semelhantes: revisao_id do pedido volta na resposta para rastreio", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const revisao = "a".repeat(64);
  const ok = await chamar("semelhantes", { tipologia: "Galpão", revisao_id: revisao });
  assert.equal(ok.status, 200);
  assert.equal((ok.corpo as { revisao_id: string }).revisao_id, revisao);
  const invalido = await chamar("semelhantes", { tipologia: "Galpão", revisao_id: "abc" });
  assert.deepEqual((invalido.corpo as { detail: { loc: unknown[] }[] }).detail.map(({ loc }) => loc), [["body", "revisao_id"]]);
});

test("HTTP semelhantes: base escolhe a fonte, inválida é 422 e fonte fora do ar vem em fontes_indisponiveis", async (t) => {
  const { app, chamar, catalogo } = await subir();
  t.after(() => app.close());
  const comum = await chamar("semelhantes", { tipologia: "Galpão", base: "comum" });
  assert.equal(comum.status, 200);
  const corpo = comum.corpo as { base: string; semelhantes: { origem: string; modelo_versao_id: number | null; obra: { id: number | null; nome: string } }[] };
  assert.equal(corpo.base, "comum");
  assert.deepEqual(corpo.semelhantes.map((s) => [s.origem, s.obra.id, s.obra.nome, s.modelo_versao_id]), [["comum", null, "Galpão-modelo", 7]]);

  const nula = await chamar("semelhantes", { tipologia: "Galpão", base: null });
  assert.equal((nula.corpo as { base: string }).base, "minhas");

  const invalida = await chamar("semelhantes", { tipologia: "Galpão", base: "todas" });
  assert.equal(invalida.status, 422);
  assert.deepEqual((invalida.corpo as { detail: { type: string; loc: unknown[] }[] }).detail.map(({ type, loc }) => [type, loc]),
    [["literal_error", ["body", "base"]]]);

  catalogo.indisponivel = true;
  const ambas = await chamar("semelhantes", { tipologia: "Galpão", base: "ambas" });
  assert.equal(ambas.status, 200);
  assert.deepEqual((ambas.corpo as { fontes_indisponiveis: unknown }).fontes_indisponiveis,
    [{ fonte: "comum", mensagem: "Base comum temporariamente indisponível" }]);
  const soComum = await chamar("semelhantes", { tipologia: "Galpão", base: "comum" });
  assert.deepEqual([soComum.status, soComum.corpo], [503, { detail: "Busca temporariamente indisponível" }]);
});

test("HTTP assistente: base no multipart chega à busca", async (t) => {
  const { app, chamarMultipart, modelo, catalogo } = await subir();
  t.after(() => app.close());
  modelo.respostas.push(
    { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "t0", name: "montar_busca", input: { tipologia: "Galpão" } } }] }, parada: "tool_use" },
    { mensagem: { role: "assistant", content: [{ text: "ok" }] }, parada: "end_turn" },
  );
  const formulario = new FormData();
  formulario.append("pergunta", "galpão de 1000 m²");
  formulario.append("base", "comum");
  formulario.append("anexos", new Blob(["Galpão de 1000 m²"]), "memorial.pdf");
  const r = await chamarMultipart(formulario);
  assert.equal(r.status, 200);
  assert.equal((r.corpo as { base: string }).base, "comum");
  assert.equal(catalogo.chamadas.length, 1);
});

const revisaoDoGabarito = (empresa = EMPRESA_A) => pedidoDasFontes([{
  origem: { fonte: "pedido" }, texto: "Galpão de 1.000 m² em MT, piso de 0,10 m", dados: { tipologia: "Galpão", area: "1.000 m²", espessura: "0,10 m" },
}], empresa, SEGREDO);

const ORCAMENTISTA = { [EMPRESA_A]: ["obra:ver", "insumo:ver", "orcamento:criar", "preco:ver"], [EMPRESA_B]: ["obra:ver"] };

test("HTTP servicos/calcular: gabarito do piso com fórmula, insumos, horas, preços, custo e geracao_id estável", async (t) => {
  const { app, chamar, composicoes, precos } = await subir(ORCAMENTISTA);
  t.after(() => app.close());
  const corpo = { revisao: revisaoDoGabarito(), data_base: "2026-01-15", servicos: [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }] };
  const ok = await chamar("servicos/calcular", corpo);
  assert.equal(ok.status, 200);
  const r = ok.corpo as { geracao_id: string; servicos: Record<string, unknown>[] };
  const [piso] = r.servicos;
  assert.deepEqual([piso.quantidade_calculada, piso.quantidade_adotada, piso.unidade, piso.conta],
    ["100.0000", "100.0000", "m³", "1000 m² × 0.1 m = 100.0000 m³"]);
  assert.deepEqual((piso.insumos as { codigo: string; quantidade: string }[]).map(({ codigo, quantidade }) => [codigo, quantidade]),
    [["CONCRETO-TESTE", "100.0000"], ["MO-TESTE", "50.0000"]]);
  assert.deepEqual(piso.horas_por_especialidade, [{ especialidade: "concreteiro", horas: "50.0000" }]);
  assert.deepEqual(piso.pendencias, []);
  assert.deepEqual((piso.insumos as Record<string, unknown>[]).map(({ preco_unitario, custo, fonte, vigencia, entra_no_custo }) =>
    [preco_unitario, custo, fonte, vigencia, entra_no_custo]), [
    ["300.00", "30000.00", "tabela_propria", "2026-01-01", true], ["40.00", "2000.00", "tabela_propria", "2026-01-01", true],
  ]);
  assert.deepEqual([piso.custo_direto_conhecido, piso.itens_precificados, piso.itens_pendentes, piso.preco_composicao], ["32000.00", 2, 0, null]);
  assert.match((piso.origem as { composicao_id: string }).composicao_id, /^[0-9a-f-]{36}$/);
  assert.deepEqual([(r as unknown as { fontes_preco: string[] }).fontes_preco, (r as unknown as { pode_ver_precos: boolean }).pode_ver_precos],
    [["tabela_propria", "fornecedor"], true]);
  assert.equal(composicoes.chamadas[0].empresa, EMPRESA_A);
  assert.deepEqual(precos.chamadas.map(({ empresa, pedido }) => [empresa, pedido.data_base, pedido.linhas.map(({ codigo }) => codigo)]),
    [[EMPRESA_A, "2026-01-15", ["CONCRETO-TESTE", "MO-TESTE"]]]);
  const repetida = await chamar("servicos/calcular", corpo);
  assert.equal((repetida.corpo as { geracao_id: string }).geracao_id, r.geracao_id);
});

test("HTTP servicos/calcular: composições ou preços fora do ar é 503; revisão de outra empresa e entrada inválida são 422", async (t) => {
  const { app, chamar, composicoes, precos } = await subir(ORCAMENTISTA);
  t.after(() => app.close());
  const servicos = [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }];
  composicoes.indisponivel = true;
  assert.deepEqual(await chamar("servicos/calcular", { revisao: revisaoDoGabarito(), data_base: "2026-01-15", servicos })
    .then(({ status, corpo }) => [status, corpo]), [503, { detail: "Composições indisponíveis" }]);
  composicoes.indisponivel = false;
  precos.indisponivel = true;
  assert.deepEqual(await chamar("servicos/calcular", { revisao: revisaoDoGabarito(), data_base: "2026-01-15", servicos })
    .then(({ status, corpo }) => [status, corpo]), [503, { detail: "Preços indisponíveis" }]);
  precos.indisponivel = false;
  const outra = await chamar("servicos/calcular", { revisao: revisaoDoGabarito(EMPRESA_B), data_base: "2026-01-15", servicos });
  assert.equal(outra.status, 422);
  assert.deepEqual((outra.corpo as { detail: { loc: unknown[] }[] }).detail[0].loc, ["body", "revisao", "revisao_id"]);
  const semData = await chamar("servicos/calcular", { revisao: revisaoDoGabarito(), data_base: "15/01/2026", servicos });
  assert.deepEqual([semData.status, (semData.corpo as { detail: { loc: unknown[] }[] }).detail[0].loc], [422, ["body", "data_base"]]);
  const semServicos = await chamar("servicos/calcular", { revisao: revisaoDoGabarito(), data_base: "2026-01-15" });
  assert.equal(semServicos.status, 422);
});

test("HTTP servicos/calcular: código fora da regra das composições é 422 em lista, antes de chegar ao acervo", async (t) => {
  const { app, chamar, composicoes } = await subir(ORCAMENTISTA);
  t.after(() => app.close());
  const r = await chamar("servicos/calcular", {
    revisao: revisaoDoGabarito(), data_base: "2026-01-15", servicos: [{ codigo: "PISO TESTE", medicao: "area_x_espessura" }],
  });
  assert.equal(r.status, 422);
  assert.deepEqual(r.corpo, { detail: [{
    type: "value_error", loc: ["body", "servicos", 0, "codigo"],
    msg: "Value error, codigo da composição: letras e dígitos, separados por um ponto, hífen ou sublinhado", input: "PISO TESTE", ctx: { error: {} },
  }] });
  assert.equal(composicoes.chamadas.length, 0);
});

test("HTTP servicos/calcular: sem insumo:ver calcula a quantidade e traz a pendência por serviço, sem lista vazia nem zero", async (t) => {
  const { app, chamar, precos } = await subir({ [EMPRESA_A]: ["obra:ver"] });
  t.after(() => app.close());
  const r = await chamar("servicos/calcular", {
    revisao: revisaoDoGabarito(), data_base: "2026-01-15", servicos: [{ codigo: "PISO-TESTE", medicao: "area_x_espessura" }],
  });
  assert.equal(r.status, 200);
  const [piso] = (r.corpo as { servicos: Record<string, unknown>[] }).servicos;
  assert.deepEqual([piso.quantidade_adotada, piso.origem, piso.custo_pela, piso.insumos, piso.custo_direto_conhecido],
    ["100.0000", null, null, [], null]);
  assert.deepEqual(piso.pendencias, [{
    tipo: "composicao_sem_permissao", servico: "PISO-TESTE", composicao: "PISO-TESTE", item: null, campo: null,
    mensagem: "sem permissão para ver composições",
  }]);
  assert.equal(precos.chamadas.length, 0);
});

test("HTTP indicadores: 200 com indicador por área e custo fixo sem extrapolar; corpo inválido é 422; sem obra:ver é 403", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const ok = await chamar("indicadores", { obras: [1] });
  assert.equal(ok.status, 200);
  const { indicadores, obras_fora } = ok.corpo as { indicadores: Record<string, unknown>[]; obras_fora: unknown[] };
  assert.deepEqual(obras_fora, []);
  assert.deepEqual(indicadores.map((i) => [i.chave, i.situacao, i.indicador, i.unidade_indicador]), [
    ["mobilizacao|vb", "custo_fixo", null, null], ["piso-industrial|m³", "calculado", "0.12", "m³/m²"],
  ]);
  assert.equal((await chamar("indicadores", { obras: ["um"] })).status, 422);
  assert.equal((await chamar("indicadores", { obras: Array.from({ length: 31 }, (_, i) => i + 1) })).status, 422);
  assert.equal((await chamar("indicadores", { modelos: [0] })).status, 422);
  const outra = await chamar("indicadores", { obras: [1] }, { Authorization: "Bearer valido", "X-Empresa-Id": EMPRESA_B });
  assert.equal(outra.status, 403);
});
