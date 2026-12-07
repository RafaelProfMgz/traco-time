import { expect, test } from "@playwright/test";
import { EMPRESA, entrar, simularApi } from "./api-simulada";

test("login: entra com e-mail e senha, valida a sessão na API e cai no dashboard", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  expect(chamadas.some((c) => c.caminho === "/auth/me")).toBe(true);
  await expect(page.getByRole("link", { name: "Novo orçamento" }).first()).toBeVisible();
});

test("login: sessão recusada pela API não entra", async ({ page }) => {
  await simularApi(page, [(_, u) => (u.pathname === "/auth/me" ? { status: 401, json: { detail: "Não autenticado" } } : undefined)]);
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("pessoa@exemplo.test");
  await page.getByLabel("Senha", { exact: true }).fill("senha-de-teste-1");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("#erro-login")).toHaveText("Sessão expirada. Entre novamente.");
  await expect(page).toHaveURL(/\/login$/);
});

test("Planejar com anexo: o arquivo vai ao assistente, o ranking aparece e as referências exportam em XLSX e CSV", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  await page.goto("/projetar");

  await page.locator("#pedido").fill("Armazém graneleiro de 5.000 m² em Mato Grosso");
  await page.getByLabel(/^Arquivos do pedido/).setInputFiles({ name: "memorial-ficticio.txt", mimeType: "text/plain", buffer: Buffer.from("Área de 5.000 m².") });
  await expect(page.getByRole("list", { name: "Arquivos anexados" })).toContainText("memorial-ficticio.txt");
  await page.getByRole("button", { name: /Buscar obras/ }).click();

  await expect(page.getByRole("log", { name: "Conversa com o TRAÇO", includeHidden: true })).toContainText("As duas obras do acervo são do mesmo porte.");
  const pedido = chamadas.find((c) => c.caminho === "/planejamento/assistente");
  expect(pedido?.empresa).toBe(EMPRESA.id);
  expect(pedido?.tipo).toMatch(/^multipart\/form-data/);
  expect(pedido?.corpo).toContain('filename="memorial-ficticio.txt"');

  const painel = page.getByRole("dialog").or(page.getByRole("region", { name: "Dados do projeto" }));
  await painel.getByRole("tab", { name: "Ranking" }).click();
  await expect(painel.getByText("Armazém Fictício Norte").first()).toBeVisible();
  await painel.getByRole("tab", { name: "Materiais" }).click();

  for (const formato of ["xlsx", "csv"] as const) {
    const download = page.waitForEvent("download");
    await painel.getByRole("button", { name: `Exportar ${formato.toUpperCase()}` }).click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`^referencias-\\d{4}-\\d{2}-\\d{2}\\.${formato}$`));
    await expect(painel.getByRole("status").filter({ hasText: `Arquivo ${formato.toUpperCase()} gerado` })).toBeVisible();
  }
  const exportacoes = chamadas.filter((c) => c.caminho === "/exportacao/referencias").map((c) => JSON.parse(c.corpo ?? "{}"));
  expect(exportacoes.map((e) => e.formato)).toEqual(["xlsx", "csv"]);
  expect(exportacoes[0].itens.map((i: { id: string }) => i.id).sort()).toEqual(["101", "102", "201", "202"]);
});

test("Planejar: exportação recusada mostra o erro e não baixa nada", async ({ page }) => {
  await simularApi(page, [(_, u) => (u.pathname === "/exportacao/referencias" ? { status: 403, json: { detail: "Sem permissão" } } : undefined)]);
  await entrar(page);
  await page.goto("/projetar");
  await page.locator("#pedido").fill("Armazém graneleiro de 5.000 m² em Mato Grosso");
  await page.getByRole("button", { name: /Buscar obras/ }).click();
  const painel = page.getByRole("dialog").or(page.getByRole("region", { name: "Dados do projeto" }));
  await painel.getByRole("tab", { name: "Materiais" }).click();
  await painel.getByRole("button", { name: "Exportar XLSX" }).click();
  await expect(painel.getByText("Seu perfil não tem permissão para esta ação.", { exact: false })).toBeVisible();
});

test("comparar obras: as duas obras lado a lado e o item em comum entre elas", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/obras?comparar=1,2");

  const painel = page.getByRole("dialog", { name: "Comparar obras" });
  const tabela = painel.getByRole("table").first();
  await expect(tabela).toContainText("Armazém Fictício Norte");
  await expect(tabela).toContainText("Armazém Fictício Sul");
  await expect(tabela).toContainText("memorial-sul.pdf");

  const itens = painel.getByRole("region", { name: /Itens de planilha/ });
  await expect(itens.getByRole("heading")).toHaveText("Itens de planilha (1)");
  await expect(itens).toContainText("Concreto fck 30 MPa");
  await expect(itens).not.toContainText("Telha metálica");
  await itens.getByLabel("Só itens presentes em mais de uma obra").uncheck();
  await expect(itens).toContainText("Telha metálica");
});

test("obras: marcar duas obras abre a comparação e o detalhe abre em painel", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/obras");

  await page.getByRole("checkbox", { name: "Comparar Armazém Fictício Norte" }).check();
  const barra = page.getByRole("region", { name: "Comparar obras marcadas" });
  await expect(barra.getByRole("button", { name: "Comparar" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Comparar Armazém Fictício Sul" }).check();
  await barra.getByRole("button", { name: "Comparar" }).click();
  await expect(page).toHaveURL(/\/obras\?comparar=1,2$/);
  await expect(page.getByRole("dialog", { name: "Comparar obras" })).toContainText("memorial-sul.pdf");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/obras$/);

  await page.getByRole("link", { name: "Armazém Fictício Norte" }).click();
  await expect(page).toHaveURL(/\/obras\?id=1$/);
  await expect(page.getByRole("dialog", { name: "Obra" })).toContainText("Dados do projeto");
});

test("rotas antigas de obras e armazéns redirecionam para os painéis", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/obras/1");
  await expect(page).toHaveURL(/\/obras\?id=1$/);
  await page.goto("/armazens");
  await expect(page).toHaveURL(/\/obras\?aba=armazens$/);
  await page.goto("/acervo");
  await expect(page).toHaveURL(/\/obras$/);
});

test("revisão em lote: da fila até aprovar a aba sem as linhas com alerta", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  await page.goto("/revisao");

  await page.getByRole("link", { name: "Revisar" }).click();
  await expect(page).toHaveURL(/\/revisao\?documento=7&aba=/);
  const aprovar = page.getByRole("button", { name: "Aprovar 28 linhas" });
  await expect(aprovar).toBeDisabled();
  await page.getByLabel("Conferi a amostra e as linhas com alerta contra a planilha de origem.").check();
  await aprovar.click();

  await expect(page.getByRole("status")).toContainText("28 linhas aprovadas na aba Orçamento.");
  await expect(page.getByRole("status")).toContainText("2 linhas com alerta continuam pendentes");
  const pedido = chamadas.find((c) => c.caminho.endsWith("/aprovacao"));
  expect(JSON.parse(pedido?.corpo ?? "{}")).toEqual({ incluir_alertas: false, justificativa: null });
});

test("revisão em lote: Ctrl+Enter aprova depois da conferência", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  await page.goto(`/revisao?documento=7&aba=${encodeURIComponent("Orçamento")}`);

  const conferi = page.getByLabel("Conferi a amostra e as linhas com alerta contra a planilha de origem.");
  await expect(conferi).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Marque que conferiu a amostra")).toBeVisible();
  expect(chamadas.some((c) => c.caminho.endsWith("/aprovacao"))).toBe(false);
  await conferi.check();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("status")).toContainText("28 linhas aprovadas na aba Orçamento.");
});

test("redirects: rotas antigas de cadastros e revisão levam às telas novas", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/fornecedores/1");
  await expect(page).toHaveURL(/\/fornecedores\?id=1$/);
  await page.goto("/revisao/aba?documento=7&aba=Or%C3%A7amento");
  await expect(page).toHaveURL(/\/revisao\?documento=7&aba=Or%C3%A7amento$/);
});

test("revisão em lote: incluir as linhas com alerta exige justificativa", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  await page.goto(`/revisao?documento=7&aba=${encodeURIComponent("Orçamento")}`);

  await page.getByLabel("Conferi a amostra e as linhas com alerta contra a planilha de origem.").check();
  await page.getByLabel(/Aprovar também as 2 linhas com alerta/).check();
  await page.getByRole("button", { name: "Aprovar 30 linhas" }).click();
  await expect(page.getByText("Escreva uma justificativa com pelo menos 5 caracteres")).toBeVisible();
  expect(chamadas.some((c) => c.caminho.endsWith("/aprovacao"))).toBe(false);

  await page.getByRole("textbox", { name: "Justificativa" }).fill("Conferido na planilha de origem");
  await page.getByRole("button", { name: "Aprovar 30 linhas" }).click();
  await expect(page.getByRole("status")).toContainText("30 linhas aprovadas na aba Orçamento.");
  const pedido = chamadas.find((c) => c.caminho.endsWith("/aprovacao"));
  expect(JSON.parse(pedido?.corpo ?? "{}")).toEqual({ incluir_alertas: true, justificativa: "Conferido na planilha de origem" });
});

const ORCAMENTO = { id: "o1", codigo: "ORC-001", titulo: "Armazém Fictício 5.000 m²", status: "rascunho", criado_em: "2026-03-10T12:00:00Z", total: "1250000.00", autor: null, n_itens: 4, itens_sem_custo: 0 };
const orcamentosSimulados = (lista: object[]) => (_: unknown, u: URL) => (u.pathname === "/orcamentos" ? { json: { orcamentos: lista, pode_ver_precos: true } } : undefined);

test("Início: abre em Comercial, troca para Qualidade pela URL e mostra os últimos orçamentos", async ({ page }) => {
  await simularApi(page, [orcamentosSimulados([ORCAMENTO])]);
  await entrar(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Continuar de onde parou" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Armazém Fictício 5\.000 m²/ })).toHaveAttribute("href", "/historicos/o1");
  await expect(page.getByRole("tab", { name: "Comercial" })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("tab", { name: "Qualidade do acervo" }).click();
  await expect(page).toHaveURL(/\/dashboard\?aba=qualidade$/);
  await expect(page.getByText("Qualidade do acervo medida no banco")).toBeVisible();

  await page.getByRole("tab", { name: "Comercial" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("Início: sem orçamentos mostra os primeiros passos; com rascunho do Planejar, oferece continuar", async ({ page }) => {
  await simularApi(page, [orcamentosSimulados([])]);
  await entrar(page);
  await expect(page.getByRole("heading", { name: "Primeiros passos" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Importar fornecedores" })).toHaveAttribute("href", "/fornecedores?importar=1");

  await page.evaluate((empresa) => sessionStorage.setItem("traco:projetar", JSON.stringify({ empresa, turnos: [], texto: "Galpão de 2.000 m² no Paraná" })), EMPRESA.id);
  await page.reload();
  const bloco = page.getByRole("region", { name: "Continuar de onde parou" });
  await expect(bloco).toContainText("Galpão de 2.000 m² no Paraná");
  await bloco.getByRole("link", { name: /Rascunho no Planejar/ }).click();
  await expect(page).toHaveURL(/\/projetar$/);
  await expect(page.locator("#pedido")).toHaveValue("Galpão de 2.000 m² no Paraná");
});

test("rotas antigas /painel, /empresa e /conta redirecionam para o Início", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/painel");
  await expect(page).toHaveURL(/\/dashboard\?aba=qualidade$/);
  await page.goto("/conta");
  await expect(page).toHaveURL(/\/dashboard\?config=conta$/);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Planejar: o painel do projeto abre pela URL (?projeto=) e o Voltar o fecha", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/projetar");
  await page.locator("#pedido").fill("Armazém graneleiro de 5.000 m² em Mato Grosso");
  await page.getByRole("button", { name: /Buscar obras/ }).click();
  await expect(page).toHaveURL(/\/projetar\?projeto=0$/);
  const painel = page.getByRole("dialog").or(page.getByRole("region", { name: "Dados do projeto" }));
  await expect(painel.getByRole("tab", { name: "Ranking" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/projetar$/);
  await expect(painel.getByRole("tab", { name: "Ranking" })).toHaveCount(0);
});
