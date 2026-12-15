import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { rotasExtras } from "../capturas/dados-capturas";
import { entrar, simularApi } from "./api-simulada";

const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];
const VIEWS = [{ n: "desktop", width: 1440, height: 900 }, { n: "celular", width: 390, height: 844 }];
const TEMAS = ["light", "dark"] as const;

const PUBLICAS = ["/", "/login", "/cadastro"];
const APP = [
  "/dashboard", "/dashboard?aba=qualidade", "/projetar", "/historicos", "/historicos/1", "/obras", "/obras?id=1",
  "/obras?comparar=1,2", "/fornecedores", "/fornecedores?id=1", "/precos", "/revisao", "/dashboard?config=empresa", "/dashboard?config=conta",
  "/integracoes", "/integracoes?id=sinapi",
  "/integracoes", "/integracoes?id=sinapi",
];

async function auditar(page: Page, rotulo: string, achados: string[]) {
  await page.waitForLoadState("load");
  await page.waitForTimeout(700);
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const graves = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  if (process.env.A11Y_LISTAR) {
    for (const v of violations.filter((x) => x.impact === "moderate" || x.impact === "minor")) console.log(`LEVE ${rotulo} ${v.impact} ${v.id} (${v.nodes.length})`);
  }
  for (const v of graves) {
    achados.push(`${rotulo} → ${v.impact} ${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")} :: ${v.nodes[0]?.any[0]?.message ?? v.help}`);
  }
}

for (const tema of TEMAS) {
  for (const v of VIEWS) {
    test.describe(`${v.n} ${tema}`, () => {
      test.use({ viewport: { width: v.width, height: v.height }, colorScheme: tema });

      test("telas públicas", async ({ page }) => {
        test.setTimeout(120_000);
        const achados: string[] = [];
        await page.route("http://api.traco.e2e/**", (rt) => rt.fulfill({ status: 401, json: { detail: "x" }, headers: { "access-control-allow-origin": "*" } }));
        for (const r of PUBLICAS) {
          await page.goto(r);
          await auditar(page, r, achados);
        }
        expect(achados, "violações serious/critical").toEqual([]);
      });

      test("telas do app", async ({ page }) => {
        test.setTimeout(240_000);
        const achados: string[] = [];
        await simularApi(page, rotasExtras);
        await entrar(page);
        for (const r of APP) {
          await page.goto(r);
          await auditar(page, r, achados);
        }
        await page.goto("/projetar");
        // Sob carga o clique pode vir antes da hidratação: repete o pedido até a resposta aparecer.
        await expect(async () => {
          await page.locator("#pedido").fill("Armazém graneleiro de 5.000 m² em Mato Grosso");
          await page.getByRole("button", { name: /Buscar obras/ }).click();
          await expect(page.getByText("Resposta da IA, não validada").first()).toBeVisible({ timeout: 8_000 });
        }).toPass({ timeout: 60_000 });
        // Resultado pronto: no celular o painel "Dados do projeto" abre sozinho como modal.
        await auditar(page, "/projetar com resultado (painel)", achados);
        const dialogo = page.getByRole("dialog", { name: "Dados do projeto" });
        if (await dialogo.isVisible()) {
          await page.keyboard.press("Escape");
          await expect(dialogo).toBeHidden();
        }
        await auditar(page, "/projetar com resultado", achados);
        expect(achados, "violações serious/critical").toEqual([]);
      });
    });
  }
}
