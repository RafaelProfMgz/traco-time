import { expect, test } from "@playwright/test";
import { rotasExtras } from "../capturas/dados-capturas";
import { entrar, RESPOSTA_ASSISTENTE, simularApi, type Chamada, type Rota } from "./api-simulada";

const ORCAMENTO = "o0000000-0000-4000-8000-000000000001";
const nulos = Object.fromEntries(["tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"].map((c) => [c, null]));
const valor = (v: string, unidade: string | null) => ({ valor_original: v, unidade_original: unidade, valor: v, unidade, natureza: "confirmado", origem: { fonte: "usuario" } });
const PEDIDO = {
  revisao_id: "1".repeat(64),
  revisao_anterior: null,
  campos: { ...nulos, tipologia: valor("Armazém graneleiro", null), uf: valor("MT", null), area: valor("1000.0000", "m²"), espessura: valor("0.1000", "m") },
  especificacoes: [],
  conflitos: [],
  lacunas: [],
};

const servico = (adotada: string, ajuste: { quantidade: string; justificativa: string } | null) => ({
  codigo: "PISO-CONC",
  medicao: "area_x_espessura",
  quantidade_calculada: "100.0000",
  quantidade_adotada: adotada,
  unidade: "m³",
  formula: "área × espessura",
  conta: "1000 m² × 0,1 m = 100 m³",
  parametros: [{ campo: "area", valor: "1000.0000", unidade: "m²", natureza: "confirmado" }, { campo: "espessura", valor: "0.1000", unidade: "m", natureza: "confirmado" }],
  ajuste_manual: ajuste,
  origem: { composicao_id: "9f0e0000-0000-4000-8000-000000000001", codigo: "PISO-CONC", descricao: "Piso de concreto", versao: 2, origem: "empresa", unidade: "m³", vigente_desde: "2026-01-01", usa_custo: "filhos" },
  custo_pela: "insumos",
  insumos: [
    { tipo: "material", codigo: "CONC30", descricao: "Concreto fck 30 MPa", unidade: "m³", quantidade: adotada, origens: [], preco_unitario: "450.00", fonte: "tabela_propria", vigencia: "2026-03-01", motivo: "codigo_unidade", custo: String(Number(adotada) * 450) },
    { tipo: "mao_de_obra", codigo: "PEDR", descricao: "Pedreiro", unidade: "h", quantidade: "50.0000", origens: [], preco_unitario: null, fonte: null, vigencia: null, motivo: "sem_preco", custo: null },
  ],
  horas_por_especialidade: [{ especialidade: "Pedreiro", horas: "50.0000" }],
  chave_medicao: "3".repeat(64),
  recalculo: null,
  pendencias: [{ tipo: "coeficiente_ausente", servico: "PISO-CONC", composicao: "PISO-CONC", item: "VIB", campo: null, mensagem: "O vibrador não tem coeficiente na composição." }],
  custo_direto_conhecido: String(Number(adotada) * 450),
  itens_precificados: 1,
  itens_pendentes: 1,
});

const calcular: Rota = (r, u) => {
  if (u.pathname === "/composicoes") return { json: [{ id: "c1", codigo: "PISO-CONC", descricao: "Piso de concreto", unidade: "m³", versao: 2, origem: "empresa", vigente_desde: "2026-01-01", usa_custo: "filhos", itens: [] }] };
  if (u.pathname !== "/planejamento/servicos/calcular") return undefined;
  const corpo = JSON.parse(r.postData() ?? "{}") as { servicos: { ajuste_manual?: { quantidade: string; justificativa: string } | null }[] };
  const ajuste = corpo.servicos[0].ajuste_manual ?? null;
  return { json: { geracao_id: (ajuste ? "b" : "a").repeat(64), revisao_id: PEDIDO.revisao_id, data_base: "2026-12-08", servicos: [servico(ajuste ? "120.0000" : "100.0000", ajuste)], afetados: [] } };
};

const assistente: Rota = (_, u) =>
  u.pathname === "/planejamento/assistente" ? { json: { ...RESPOSTA_ASSISTENTE, pedido: PEDIDO, base: "minhas", fontes_indisponiveis: [] } } : undefined;

const REVISAO = {
  id: "r1",
  numero: 1,
  orcamento_id: ORCAMENTO,
  estado: "preliminar",
  criada_em: "2026-12-08T12:00:00Z",
  responsavel: { id: "u1", nome: "Engenheira Exemplo" },
  data_base: "2026-12-01",
  escopo: "Piso do armazém",
  exclusoes: "Terraplenagem",
  premissas: "Concreto usinado",
  linhas: [{ ordem: 1, descricao: "Aço CA-50", unidade: "kg", quantidade: "1200.0000", preco_unitario: "8.50", custo: "10200.00" }],
  servicos: [servico("100.0000", null)],
  cobertura: { estado: "parcial", itens_precificados: 2, itens_pendentes: 1 },
  custo_direto: null,
  custo_direto_conhecido: "55200.00",
  bdi_pct: "22.5",
  preco_final: null,
  pendencias: [{ tipo: "sem_preco", mensagem: "Pedreiro: nenhuma fonte tem preço." }],
};

function revisoes(lista: object[]): Rota {
  return (r, u) => {
    if (u.pathname === `/orcamentos/${ORCAMENTO}/revisoes`) {
      if (r.method() === "POST") {
        lista.unshift(REVISAO);
        return { status: 201, json: REVISAO };
      }
      return { json: lista };
    }
    if (u.pathname === `/orcamentos/${ORCAMENTO}/revisoes/1`) return { json: REVISAO };
    if (u.pathname === `/orcamentos/${ORCAMENTO}/revisoes/1/planilha`) return { corpo: "a;b\n", tipo: "text/csv" };
    return undefined;
  };
}

const corpos = (chamadas: Chamada[], caminho: string) =>
  chamadas.filter((c) => c.caminho === caminho && c.metodo === "POST").map((c) => JSON.parse(c.corpo ?? "{}") as Record<string, unknown>);

test("E3: calcula serviços pelas medidas, ajusta com justificativa e leva ao rascunho uma vez", async ({ page }) => {
  const chamadas = await simularApi(page, [assistente, calcular, ...rotasExtras]);
  await entrar(page);
  await page.goto("/projetar");
  await page.locator("#pedido").fill("Armazém graneleiro de 1.000 m² em Mato Grosso, piso de 10 cm");
  await page.getByRole("button", { name: /Buscar obras/ }).click();
  await page.getByRole("button", { name: "Revisar obras e montar orçamento" }).click();
  await page.getByRole("tab", { name: /Calculadora/ }).click();

  await page.getByLabel("Composição 1").fill("PISO-CONC");
  await page.getByRole("button", { name: "Calcular serviços" }).click();
  const servicos = page.getByRole("region", { name: "Conteúdo da calculadora" });
  await expect(servicos).toContainText("1000 m² × 0,1 m = 100 m³");
  await expect(servicos).toContainText("Tabela própria, vigente desde 01/03/2026");
  await expect(servicos).toContainText("Sem preço: nenhuma fonte tem preço");
  await expect(servicos).toContainText("O vibrador não tem coeficiente na composição.");
  await expect(servicos).toContainText("Pedreiro 50 h");
  expect(corpos(chamadas, "/planejamento/servicos/calcular")[0]).toMatchObject({ revisao: { revisao_id: PEDIDO.revisao_id }, servicos: [{ codigo: "PISO-CONC", medicao: "area_x_espessura" }] });

  await page.getByRole("button", { name: "Ajustar quantidade" }).click();
  await page.getByLabel(/Quantidade adotada/).fill("120");
  await page.getByRole("button", { name: "Aplicar e recalcular" }).click();
  await expect(page.getByText("Explique por que a quantidade adotada é diferente da calculada.")).toBeVisible();
  await page.getByLabel("Justificativa").fill("Área medida em campo é maior");
  await page.getByRole("button", { name: "Aplicar e recalcular" }).click();
  await expect(servicos).toContainText("ajustada à mão");
  expect(corpos(chamadas, "/planejamento/servicos/calcular").at(-1)).toMatchObject({
    servicos: [{ codigo: "PISO-CONC", ajuste_manual: { quantidade: "120", justificativa: "Área medida em campo é maior" }, chave_medicao_anterior: "3".repeat(64) }],
  });

  await page.getByRole("button", { name: "Levar ao rascunho" }).click();
  await expect(page.getByText("Serviços levados ao rascunho do orçamento.")).toBeVisible();
  await expect(page.getByRole("button", { name: "No rascunho" })).toBeDisabled();
  await page.screenshot({ path: "test-results/e3-servicos.png", fullPage: true });
});

test("E5: emite revisão preliminar, abre a revisão gravada e imprime só ela", async ({ page }) => {
  const lista: object[] = [];
  const chamadas = await simularApi(page, [revisoes(lista), ...rotasExtras]);
  await entrar(page);
  await page.goto(`/historicos/${ORCAMENTO}`);
  await expect(page.getByText("Nenhuma revisão emitida.")).toBeVisible();

  await page.getByRole("button", { name: "Emitir revisão" }).click();
  const dialogo = page.getByRole("dialog", { name: "Emitir revisão" });
  await dialogo.getByLabel("Escopo coberto").fill("Piso do armazém");
  await dialogo.getByLabel("BDI (%)").fill("130");
  await dialogo.getByRole("button", { name: "Emitir preliminar" }).click();
  await expect(dialogo).toContainText("Informe o BDI em porcentagem");
  await dialogo.getByLabel("BDI (%)").fill("22,5");
  await dialogo.getByRole("button", { name: "Emitir preliminar" }).click();
  await expect(dialogo).toBeHidden();

  const [corpo] = corpos(chamadas, `/orcamentos/${ORCAMENTO}/revisoes`);
  expect(corpo).toMatchObject({ estado: "preliminar", escopo: "Piso do armazém", bdi_pct: "22.5" });
  expect(corpo.chave_idempotencia).toMatch(/^[0-9a-f-]{36}$/);

  const aberta = page.getByRole("article", { name: /revisão 1/ });
  await expect(aberta).toContainText("Orçamento preliminar");
  await expect(aberta).toContainText("Subtotal conhecido");
  await expect(aberta).toContainText("R$ 55.200,00");
  await expect(aberta).toContainText("22,50%");
  await expect(aberta).toContainText("Pedreiro: nenhuma fonte tem preço.");
  await expect(aberta).toContainText("Terraplenagem");
  await page.screenshot({ path: "test-results/e5-revisao.png", fullPage: true });

  const download = page.waitForEvent("download");
  await aberta.getByRole("button", { name: "Baixar CSV" }).click();
  expect((await download).suggestedFilename()).toBe("ORC-2026-001-revisao-1.csv");

  await page.evaluate(() => { document.documentElement.dataset.imprimir = "revisao"; });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#titulo-itens")).toBeHidden();
  await expect(page.locator("#titulo-revisoes")).toBeHidden();
  await expect(aberta).toBeVisible();
  await page.screenshot({ path: "test-results/e5-impressao.png", fullPage: true });
});
