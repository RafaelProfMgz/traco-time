import { expect, test, type Page } from "@playwright/test";
import { entrar, OBRAS, RESPOSTA_ASSISTENTE, simularApi, type Chamada, type Rota } from "./api-simulada";

const REVISAO_1 = "1".repeat(64);
const REVISAO_2 = "2".repeat(64);
const memorial = { fonte: "anexo", anexo: 1, nome: "memorial.pdf", pagina: 2, linha: 14, trecho: "Área construída: 5.000 m²" };
const valor = (v: Record<string, unknown>) => ({ valor_original: v.valor, unidade_original: null, unidade: null, natureza: "declarado", origem: { fonte: "pedido" }, ...v });
const nulos = Object.fromEntries(["tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"].map((c) => [c, null]));

const PEDIDO = {
  revisao_id: REVISAO_1,
  revisao_anterior: null,
  campos: {
    ...nulos,
    tipologia: valor({ valor: "Armazém graneleiro" }),
    uf: valor({ valor: "MT", natureza: "inferido" }),
    area: valor({ valor: "5000.0000", unidade: "m²", valor_original: "5.000", unidade_original: "m²", natureza: "extraido", origem: memorial }),
  },
  especificacoes: [],
  conflitos: [{
    campo: "altura",
    mensagem: "O texto e o memorial dão alturas diferentes.",
    valores: [valor({ valor: "12", unidade: "m" }), valor({ valor: "15", unidade: "m", natureza: "extraido", origem: { ...memorial, linha: 20, trecho: "Pé-direito 15 m" } })],
  }],
  lacunas: ["espessura"],
};

const assistente: Rota = (_, u) =>
  u.pathname === "/planejamento/assistente" ? { json: { ...RESPOSTA_ASSISTENTE, pedido: PEDIDO, base: "minhas", fontes_indisponiveis: [] } } : undefined;

const revisar: Rota = (r, u) => {
  if (u.pathname !== "/planejamento/pedido/revisar") return undefined;
  const { correcoes } = JSON.parse(r.postData() ?? "{}") as { correcoes: Record<string, { valor: unknown }> };
  return {
    json: {
      pedido: {
        ...PEDIDO,
        revisao_id: REVISAO_2,
        revisao_anterior: REVISAO_1,
        campos: {
          ...PEDIDO.campos,
          altura: valor({ valor: String(correcoes.altura?.valor ?? "12"), unidade: "m", natureza: "confirmado", origem: { fonte: "usuario" } }),
          espessura: valor({ valor: "0.1", unidade: "m", valor_original: "10", unidade_original: "cm", natureza: "confirmado", origem: { fonte: "usuario" } }),
        },
        conflitos: [],
        lacunas: [],
      },
      invalidados: ["semelhantes", "volume"],
    },
  };
};

const semelhantes: Rota = (r, u) => {
  if (u.pathname !== "/planejamento/semelhantes") return undefined;
  const { base, revisao_id } = JSON.parse(r.postData() ?? "{}") as { base?: string; revisao_id?: string };
  if (base === "comum") {
    return {
      json: {
        semelhantes: [{
          obra: { ...OBRAS[0], id: null, nome: "Armazém-modelo do catálogo" },
          similaridade: 77, comparados: [], ausentes: [], origem: "comum", modelo_versao_id: 31,
        }],
        base: "comum",
        revisao_id: revisao_id ?? null,
        fontes_indisponiveis: [{ fonte: "indice_comum", mensagem: "O índice da base comum não respondeu." }],
      },
    };
  }
  return { json: { semelhantes: RESPOSTA_ASSISTENTE.semelhantes, base: "minhas", revisao_id: revisao_id ?? null, fontes_indisponiveis: [] } };
};

const modelo: Rota = (_, u) =>
  u.pathname === "/catalogo/modelos/31"
    ? { json: { id: 31, codigo: "ARM-01", versao: 2, titulo: "Armazém-modelo do catálogo", quantitativos: [{ item: "Concreto fck 30 MPa", unidade: "m3", quantidade: "100.0000" }], fatores: [] } }
    : undefined;

async function pedir(page: Page) {
  await page.goto("/projetar");
  await page.locator("#pedido").fill("Armazém graneleiro de 5.000 m² em Mato Grosso");
  await page.getByRole("button", { name: /Buscar obras/ }).click();
}

const corpos = (chamadas: Chamada[], caminho: string) =>
  chamadas.filter((c) => c.caminho === caminho).map((c) => JSON.parse(c.corpo ?? "{}") as Record<string, unknown>);

test("medidas do pedido: origem, conflito e lacuna vão numa revisão que refaz a busca", async ({ page }) => {
  const chamadas = await simularApi(page, [assistente, revisar, semelhantes]);
  await entrar(page);
  await pedir(page);

  const medidas = page.getByRole("form", { name: "Medidas do pedido" });
  await expect(medidas).toContainText("5.000 m²");
  await expect(medidas).toContainText("memorial.pdf, página 2, linha 14");
  await expect(medidas).toContainText("inferido, confira");
  await expect(medidas).toContainText("Altura: as fontes não batem");

  await medidas.getByRole("radio", { name: /15 m/ }).check();
  await medidas.getByLabel("Qual a espessura, em m?").fill("10 cm");
  await medidas.getByRole("button", { name: "Confirmar uf" }).click();
  await medidas.getByRole("button", { name: /Atualizar o pedido com essas 3 respostas/ }).click();

  await expect(page.getByRole("form", { name: "Medidas do pedido" })).toContainText("Precisa recalcular");
  const [enviado] = corpos(chamadas, "/planejamento/pedido/revisar");
  expect(enviado).toMatchObject({
    revisao: { revisao_id: REVISAO_1 },
    correcoes: { altura: { valor: 15, unidade: "m" }, espessura: { valor: "10 cm" }, uf: { valor: "MT" } },
  });
  expect(corpos(chamadas, "/planejamento/semelhantes").at(-1)).toMatchObject({ revisao_id: REVISAO_2, base: "minhas", altura: 15 });
});

test("base comum: referência mostra modelo e versão e fonte fora do ar vira aviso", async ({ page }) => {
  const chamadas = await simularApi(page, [assistente, semelhantes, modelo]);
  await entrar(page);
  await pedir(page);
  await expect(page.getByRole("form", { name: "Medidas do pedido" })).toBeVisible();
  expect(corpos(chamadas, "/planejamento/assistente")[0]).toMatchObject({ base: "minhas" });

  await page.getByRole("radio", { name: "Base comum" }).check({ force: true });
  const conversa = page.getByRole("log", { name: "Conversa com o TRAÇO", includeHidden: true });
  await expect(conversa).toContainText("Modelo comum, versão 2");
  await expect(conversa).toContainText("O índice da base comum não respondeu.");
  expect(corpos(chamadas, "/planejamento/semelhantes").at(-1)).toMatchObject({ base: "comum", revisao_id: REVISAO_1 });
});
