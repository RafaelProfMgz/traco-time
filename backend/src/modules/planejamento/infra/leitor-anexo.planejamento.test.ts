import assert from "node:assert/strict";
import { test } from "node:test";
import type { LeituraDoArquivo, PedidosPublico } from "../../pedidos/pedidos.module";
import type { Mensagem } from "../domain/assistente";
import type { ObraReferencia } from "../domain/planejamento";
import { LeitorDeAnexoDePedidos } from "./leitor-anexo";
import { ATOR, CandidatosFalsos, DadosFalsos, EMPRESA_A, ModeloFalso, RankingFalso, validarChavesFalso, type Resposta, SEGREDO } from "../application/dobles";
import { PlanejamentoService } from "../application/planejamento.service";

const A = { empresa: EMPRESA_A, permissoes: ["obra:ver"] };
const G1000: ObraReferencia & { empresa: string } = {
  id: 1, nome: "Galpão fictício", tipologia: "Galpão", cidade: null, uf: "MT", ano: 2020, area_m2: "1000.00", status: "aprovado",
  comprimento: null, largura: null, altura: null, capacidade: null, fundacao: null, arquivo: null, empresa: EMPRESA_A,
};
const pagina = (numero: number, texto: string, fonte: "nativo" | "ocr" = "nativo") => ({ numero, texto, fonte, confianca: fonte === "ocr" ? 0.4 : null });

/** O papel do modelo: lê do bloco do anexo a tipologia, a UF e a primeira área com m². */
function modeloQueLe(mensagens: Mensagem[]): Resposta {
  const recebido = String(mensagens[0].content[0].text);
  const dados: Record<string, unknown> = {};
  if (/galp[aã]o/i.test(recebido)) dados.tipologia = "Galpão";
  const area = /(\d{1,3}(?:\.\d{3})+|\d+)\s*m²/.exec(recebido);
  if (area) dados.area = Number(area[1].replaceAll(".", ""));
  if (/\bMT\b/.test(recebido)) dados.uf = "MT";
  const input = { entendimento: "Pedido de galpão", ...dados, fontes: [{ fonte: "anexo 1", ...dados }] };
  return { mensagem: { role: "assistant", content: [{ toolUse: { toolUseId: "m", name: "montar_busca", input } }] }, parada: "tool_use" };
}

async function perguntar(leitura: LeituraDoArquivo) {
  const pedidos = { lerArquivo: async () => leitura } as unknown as PedidosPublico;
  const modelo = new ModeloFalso();
  modelo.respostas.push(modeloQueLe, { mensagem: { role: "assistant", content: [{ text: "ok" }] }, parada: "end_turn" });
  const servico = new PlanejamentoService({
    dados: new DadosFalsos([G1000], { [EMPRESA_A]: A.permissoes }), candidatos: new CandidatosFalsos({ [EMPRESA_A]: [G1000.id] }),
    ranking: new RankingFalso((_, lista) => lista.map((c) => ({ id: c.id, similaridade: 90, comparados: [], ausentes: [] }))),
    modelo, anexos: new LeitorDeAnexoDePedidos(pedidos), validarChaves: validarChavesFalso, nomeDoModelo: "modelo-teste", segredoDaRevisao: SEGREDO,
  });
  const resposta = await servico.assistente(ATOR, A, "Pedido nos anexos.", [{ nome: "memorial.pdf", conteudo: Buffer.from("x") }]);
  return { resposta, enviado: String(modelo.chamadas[0].mensagens[0].content[0].text) };
}

const MEMORIAL = { fonte: "anexo", anexo: 1, nome: "memorial.pdf" } as const;

test("E6: com páginas do serviço, a medida extraída guarda a página e o aviso vira pendência de leitura com a página", async () => {
  const { resposta, enviado } = await perguntar({
    texto: "Memorial\nGalpão em MT\nÁrea 9.999 m²\nÁrea construída de 1.000 m²",
    paginas: [pagina(1, "Memorial\nGalpão em MT"), pagina(2, "Área 9.999 m²", "ocr"), pagina(3, "Área construída de 1.000 m²")],
    avisos: [
      { tipo: "pagina_ilegivel", pagina: 2, mensagem: "A página 2 está ilegível." },
      { tipo: "tabela_duplicada", pagina: 3, mensagem: "A tabela da página 3 aparece como texto e como imagem; foi lida uma vez." },
      { tipo: "ocr_desligado", pagina: null, mensagem: "OCR desligado nesta empresa." },
    ],
  });
  assert.equal(resposta.chaves.area, "1000");
  assert.deepEqual(resposta.pedido.campos.area?.origem, { ...MEMORIAL, pagina: 3, trecho: "Área construída de 1.000 m²" });
  assert.equal(resposta.pedido.campos.area?.natureza, "extraido");
  assert.deepEqual(resposta.pedido.campos.tipologia?.origem, { ...MEMORIAL, pagina: 1, trecho: "Galpão em MT" });
  assert.doesNotMatch(enviado, /9\.999/);
  assert.deepEqual(resposta.pendencias, [
    { tipo: "leitura", origem: { ...MEMORIAL, pagina: 2 }, mensagem: "A página 2 está ilegível." },
    { tipo: "leitura", origem: { ...MEMORIAL, pagina: 3 }, mensagem: "A tabela da página 3 aparece como texto e como imagem; foi lida uma vez." },
    { tipo: "leitura", origem: MEMORIAL, mensagem: "OCR desligado nesta empresa." },
  ]);
});

test("E6: página ilegível nunca gera medida, mesmo sendo a única com a área", async () => {
  const { resposta } = await perguntar({
    texto: "Galpão em MT\nÁrea 1.000 m²",
    paginas: [pagina(1, "Galpão em MT"), pagina(2, "Área 1.000 m²", "ocr")],
    avisos: [{ tipo: "pagina_ilegivel", pagina: 2, mensagem: "A página 2 está ilegível." }],
  });
  assert.equal(resposta.chaves.area, null);
  assert.equal(resposta.pedido.campos.area, null);
  assert.ok(resposta.pedido.lacunas.includes("area"));
});

test("E6: serviço antigo, sem páginas, mantém o comportamento: origem sem página e sem pendência", async () => {
  const { resposta } = await perguntar({ texto: "Memorial\nGalpão de 1.000 m² em MT", paginas: null, avisos: [] });
  assert.equal(resposta.chaves.area, "1000");
  assert.deepEqual(resposta.pedido.campos.area?.origem, { ...MEMORIAL, trecho: "Galpão de 1.000 m² em MT" });
  assert.deepEqual(resposta.pendencias, []);
});
