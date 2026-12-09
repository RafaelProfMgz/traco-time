import { expect, test } from "@playwright/test";
import { entrar, simularApi } from "../e2e/api-simulada";
import { rotasExtras } from "./dados-capturas";

const OUT = process.env.OUT_DIR ?? "capturas-saida";
const PDF = process.env.PDF_REAL;

test("prancha pública real", async ({ page }) => {
  if (!PDF) {
    test.skip(true, "Informe o PDF público de teste em PDF_REAL.");
    return;
  }
  test.setTimeout(240_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("insights") && !m.text().includes("404") && erros.push(m.text()));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await simularApi(page, rotasExtras);
  await entrar(page);
  await page.goto("/pranchas");
  const t0 = Date.now();
  await page.locator('input[type="file"]').setInputFiles(PDF);
  await page.locator(".prancha-canvas[data-pronto][data-objetos]").waitFor({ timeout: 180_000 });
  await page.waitForTimeout(1500);
  const host = page.locator(".prancha-canvas");
  console.log("abrir+extrair+desenhar ms:", Date.now() - t0, "objetos:", await host.getAttribute("data-objetos"), "montagem ms:", await host.getAttribute("data-montagem-ms"));
  console.log("status:", (await page.locator("p[aria-live=polite]").innerText()).replace(/\n/g, " | "));
  const select = page.getByRole("combobox", { name: "Página" });
  const paginas = await select.locator("option").count();
  expect(paginas).toBeGreaterThan(1);
  console.log("páginas:", paginas);
  await page.screenshot({ path: `${OUT}/real-1.png` });

  // Zoom no centro e janela de seleção cruzando
  const caixa = (await page.locator(".prancha-canvas canvas").boundingBox())!;
  const cx = caixa.x + caixa.width / 2, cy = caixa.y + caixa.height / 2;
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/real-2-zoom.png` });
  await page.mouse.move(cx + 120, cy + 80);
  await page.mouse.down();
  await page.mouse.move(cx - 120, cy - 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  console.log("aba seleção:", await page.getByRole("tab", { name: /Seleção/ }).innerText());
  // Mover a seleção e medir o tempo de redesenho
  const t1 = Date.now();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);
  console.log("apagar seleção ms:", Date.now() - t1, "montagem ms:", await host.getAttribute("data-montagem-ms"), "objetos:", await host.getAttribute("data-objetos"));
  await page.screenshot({ path: `${OUT}/real-3-apagado.png` });
  await page.keyboard.press("Control+z");
  await page.keyboard.press("f");
  // Fundo do PDF original por cima para comparar
  await page.getByRole("button", { name: "PDF original ao fundo" }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/real-4-fundo.png` });
  // Todas as páginas: tempo de leitura, segmentos e objetos
  let maior = { pagina: 0, segmentos: 0 };
  for (let n = 2; n <= paginas; n++) {
    await select.selectOption(String(n));
    await expect(page.getByRole("status").filter({ hasText: "Extraindo os vetores" })).toBeHidden({ timeout: 30_000 });
    await expect(select).toHaveValue(String(n));
    await page.waitForTimeout(400);
    const status = await page.locator("p[aria-live=polite]").innerText();
    const seg = Number(/([\d.]+) segmentos/.exec(status)?.[1].replace(/\./g, "") ?? 0);
    if (seg > maior.segmentos) maior = { pagina: n, segmentos: seg };
    console.log(`p${n}:`, status.split("\n").filter((l) => /objetos|segmentos/.test(l)).join(" | "), "montagem ms:", await host.getAttribute("data-montagem-ms"));
    if ([3, 8, 14].includes(n)) await page.screenshot({ path: `${OUT}/real-p${n}.png` });
  }
  await select.selectOption(String(maior.pagina));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/real-maior.png` });
  const c2 = (await page.locator(".prancha-canvas canvas").boundingBox())!;
  await page.mouse.move(c2.x + c2.width * 0.35, c2.y + c2.height * 0.45);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/real-maior-zoom.png` });
  console.log("maior página:", maior);
  expect(erros).toEqual([]);
});
