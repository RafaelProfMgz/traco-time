import { expect, test, type Page } from "@playwright/test";
import { rotasExtras } from "../capturas/dados-capturas";
import { EMPRESA, entrar, RESPOSTA_ASSISTENTE, simularApi, USUARIO, type Rota } from "./api-simulada";
import { apiDeIntegracoes } from "./integracoes-api";

test("menu, contagens, selos e busca no catálogo de integrações", async ({ page }) => {
  await simularApi(page, [apiDeIntegracoes({ estados: { "login-microsoft": { ativa: false } } })]);
  await entrar(page);
  await page.getByRole("link", { name: "Integrações", exact: true }).click();
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(page.getByText("4 disponíveis · 16 em desenvolvimento")).toBeVisible();
  await expect(page.getByRole("link", { name: /Login com Google/ })).toContainText("Ativa");
  await expect(page.getByRole("link", { name: /Login com Microsoft/ })).toContainText("Desligada");
  await expect(page.getByRole("link", { name: /Google Drive/ })).toContainText("Em desenvolvimento");

  await page.getByRole("searchbox", { name: "Buscar integrações" }).fill("drive");
  await expect(page).toHaveURL(/busca=drive/);
  await expect(page.getByRole("link", { name: /Microsoft OneDrive/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Google Drive/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Google Agenda/ })).toHaveCount(0);
});

test("SINAPI recusa UF inválida e salva UF e regime válidos", async ({ page }) => {
  const chamadas = await simularApi(page);
  const alteracoes = () => chamadas.filter(({ metodo, caminho }) => metodo === "PUT" && caminho === "/integracoes/sinapi");
  await entrar(page);
  await page.goto("/integracoes?id=sinapi");

  const painel = page.getByRole("dialog", { name: /SINAPI/ });
  const uf = painel.getByLabel(/UF padrão/);
  const salvar = painel.getByRole("button", { name: "Salvar" });
  await expect(salvar).toBeDisabled();

  // Uma opção desconhecida não viria do catálogo. Injeta-a para exercitar a validação do formulário.
  await uf.evaluate((select: HTMLSelectElement) => select.add(new Option("UF inválida", "XX")));
  await uf.selectOption("XX");
  await expect(uf).toHaveAttribute("aria-invalid", "true");
  await expect(salvar).toBeDisabled();
  expect(alteracoes()).toEqual([]);

  await uf.selectOption("GO");
  await painel.getByLabel(/Regime padrão/).selectOption("desonerado");
  await salvar.click();
  await expect(painel.getByRole("status")).toContainText(/integração salva/i);
  expect(alteracoes().map(({ corpo, empresa }) => ({ corpo: JSON.parse(corpo ?? "{}"), empresa }))).toEqual([
    { corpo: { ativa: true, configuracao: { uf_padrao: "GO", regime_padrao: "desonerado" } }, empresa: EMPRESA.id },
  ]);
});

test("desligar login Google mostra aviso antes de enviar alterações", async ({ page }) => {
  const chamadas = await simularApi(page);
  await entrar(page);
  await page.goto("/integracoes?id=login-google");

  const painel = page.getByRole("dialog", { name: /Login com Google/ });
  await painel.getByRole("switch", { name: "Ativar integração" }).press("Space");
  await expect(painel.getByText("Quem entra com Google perde o acesso a esta empresa até religar.")).toBeVisible();
  await expect(painel.getByRole("button", { name: "Salvar" })).toBeEnabled();
  expect(chamadas.some(({ metodo }) => metodo === "PUT")).toBe(false);
});

test("integrações em desenvolvimento não têm controles de configuração", async ({ page }) => {
  await simularApi(page);
  await entrar(page);
  await page.goto("/integracoes?id=google-agenda");

  const painel = page.getByRole("dialog", { name: /Google Agenda/ });
  await expect(painel.getByText("Em desenvolvimento. Ainda não pode ser ligada.")).toBeVisible();
  await expect(painel.locator("input, select, textarea, form, [role=switch]")).toHaveCount(0);
  await expect(painel.getByRole("button", { name: "Salvar" })).toHaveCount(0);
});

test("membros sem permissão veem o SINAPI em modo somente leitura", async ({ page }) => {
  await simularApi(page, [apiDeIntegracoes({ pode_gerenciar: false })]);
  await entrar(page);
  await page.goto("/integracoes?id=sinapi");

  await expect(page.getByText("Só o administrador da empresa altera as integrações.").first()).toBeVisible();
  const painel = page.getByRole("dialog", { name: /SINAPI/ });
  await expect(painel).toBeVisible();
  for (const controle of await painel.locator("input, select, textarea, [role=switch]").all()) {
    await expect(controle).toBeDisabled();
  }
  await expect(painel.getByRole("button", { name: "Salvar" })).toHaveCount(0);
});

test("OneDrive aparece nos anexos com a integração ligada e some ao desligar", async ({ page }) => {
  await simularApi(page, rotasExtras);
  await entrar(page);
  await page.goto("/obras?id=1");
  await page.getByRole("tab", { name: "Arquivos", exact: true }).click();
  const onedrive = page.getByRole("button", { name: "Do OneDrive", exact: true });
  await expect(onedrive).toBeVisible();

  await page.goto("/integracoes?id=onedrive");
  const painel = page.getByRole("dialog", { name: /OneDrive/ });
  await painel.getByRole("switch", { name: "Ativar integração" }).press("Space");
  await painel.getByRole("button", { name: "Salvar" }).click();
  await expect(painel.getByRole("status")).toContainText(/integração salva/i);

  const consulta = page.waitForResponse((response) => response.url().endsWith("/integracoes") && response.request().method() === "GET");
  await page.goto("/obras?id=1");
  await page.getByRole("tab", { name: "Arquivos", exact: true }).click();
  await consulta;
  await expect(page.getByRole("heading", { name: /^Arquivos da obra/ })).toBeVisible();
  await expect(onedrive).toHaveCount(0);
});

async function abrirCalculadora(page: Page, ativa: boolean) {
  const assistente: Rota = (_, url) => url.pathname === "/planejamento/assistente" ? {
    json: {
      ...RESPOSTA_ASSISTENTE,
      chaves: { ...RESPOSTA_ASSISTENTE.chaves, uf: null },
      pedido: {
        revisao_id: "1".repeat(64), revisao_anterior: null,
        campos: Object.fromEntries(["tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"].map((chave) => [chave, null])),
        especificacoes: [], conflitos: [], lacunas: [],
      },
      base: "minhas",
      fontes_indisponiveis: [],
    },
  } : undefined;
  await simularApi(page, [
    apiDeIntegracoes({ estados: { sinapi: { ativa, configuracao: { uf_padrao: "GO", regime_padrao: "desonerado" } } } }),
    assistente,
  ]);
  await entrar(page);
  await page.goto("/projetar");
  await page.locator("#pedido").fill("Armazém graneleiro de 1.000 m²");
  await page.getByRole("button", { name: /Buscar obras/ }).click();
  await page.getByRole("button", { name: "Revisar obras e montar orçamento" }).click();
  await page.getByRole("tab", { name: /Calculadora/ }).click();
}

test("calculadora do Projetar inicia com SINAPI ligado e UF padrão GO", async ({ page }) => {
  await abrirCalculadora(page, true);
  await expect(page.getByRole("checkbox", { name: /Usar o SINAPI/ })).toBeChecked();
  await expect(page.getByLabel("UF do SINAPI")).toHaveValue("GO");
  await expect(page.getByLabel("Regime do SINAPI")).toHaveValue("desonerado");
});


test("calculadora desabilita SINAPI e encaminha aos ajustes da integração", async ({ page }) => {
  await abrirCalculadora(page, false);
  const sinapi = page.getByRole("checkbox", { name: /Usar o SINAPI/ });
  await expect(sinapi).toBeDisabled();
  await expect(sinapi).not.toBeChecked();
  await expect(page.getByText(/SINAPI desligado em/)).toBeVisible();
  await expect(page.locator('a[href="/integracoes?id=sinapi"]')).toHaveText("Integrações");
});

const LOGIN_BLOQUEADO = "Sua empresa não permite entrar com esta conta. Use outro método de login.";

test("tela de acesso exibe a mensagem de recusa da API", async ({ page }) => {
  await simularApi(page, [(_, url) => url.pathname === "/auth/me"
    ? { status: 403, json: { detail: LOGIN_BLOQUEADO } }
    : undefined]);
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(USUARIO.email);
  await page.getByLabel("Senha", { exact: true }).fill("senha-de-teste-1");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: LOGIN_BLOQUEADO })).toBeVisible();
});

test("acesso bloqueado na empresa permite voltar ao login", async ({ page }) => {
  await simularApi(page, [(_, url) => url.pathname === "/orcamentos"
    ? { status: 403, json: { detail: LOGIN_BLOQUEADO } }
    : undefined]);
  await entrar(page);
  await expect(page.getByRole("alert").filter({ hasText: LOGIN_BLOQUEADO })).toBeVisible();
  await page.getByRole("button", { name: "Entrar com outro método" }).click();
  await expect(page).toHaveURL(/\/login$/);
});
