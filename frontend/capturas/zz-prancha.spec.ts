import { expect, test, type Page } from "@playwright/test";
import { entrar, simularApi } from "../e2e/api-simulada";
import { ALTURA_A3, LARGURA_A3, naTela } from "../lib/prancha/exemplo";
import { rotasExtras } from "./dados-capturas";

const OUT = process.env.OUT_DIR ?? "capturas-saida";

async function paraTela(page: Page, mx: number, my: number) {
  const caixa = (await page.locator(".prancha-canvas canvas").boundingBox())!;
  const e = Math.min(caixa.width / LARGURA_A3, caixa.height / ALTURA_A3) * 0.94;
  const ox = (caixa.width - LARGURA_A3 * e) / 2, oy = (caixa.height - ALTURA_A3 * e) / 2;
  const p = naTela(mx, my);
  return { x: caixa.x + ox + p.x * e, y: caixa.y + oy + p.y * e };
}

test("prancha fictícia: abrir, calibrar, medir, mover, contar", async ({ page }) => {
  const erros: string[] = [];
  page.on("console", (m) => m.type() === "error" && erros.push(m.text()));
  page.on("pageerror", (e) => erros.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  await simularApi(page, rotasExtras);
  await entrar(page);
  await page.goto("/pranchas");
  await page.getByRole("heading", { name: "Prancha editável" }).waitFor();
  await page.screenshot({ path: `${OUT}/prancha-1-inicio.png` });
  await page.getByRole("button", { name: "Abrir prancha fictícia de exemplo" }).click();
  await page.locator(".prancha-canvas[data-pronto]").waitFor();
  await expect(page.locator(".prancha-canvas")).toHaveAttribute("data-objetos", "19");
  await expect(page.getByText("1 texto já desenhado como traço", { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/prancha-2-aberta.png` });

  // Calibrar pelos 20 m do galpão
  await page.keyboard.press("k");
  for (const [mx, my] of [[0, 0], [20, 0]]) {
    const p = await paraTela(page, mx, my);
    await page.mouse.click(p.x, p.y);
  }
  await page.getByRole("textbox", { name: "Quanto mede essa cota na obra?" }).fill("20");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText(/Escala:\s*calibrada/)).toBeVisible();

  // Área do galpão como laje
  await page.keyboard.press("a");
  await page.getByRole("combobox", { name: "Medir como" }).selectOption("laje");
  for (const [mx, my] of [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]) {
    const p = await paraTela(page, mx, my);
    await page.mouse.click(p.x, p.y);
  }
  await expect(page.getByRole("article", { name: "Medição 1" })).toContainText("200,00 m²");
  await page.getByRole("article", { name: "Medição 1" }).getByRole("spinbutton", { name: /Espessura/ }).fill("0.12");
  await expect(page.getByRole("article", { name: "Medição 1" })).toContainText("24,000 m³");
  await page.locator(":focus").blur();

  // Comprimento da parede interna (10 m)
  await page.keyboard.press("m");
  for (const [mx, my] of [[5, 0], [5, 10]]) {
    const p = await paraTela(page, mx, my);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article", { name: "Medição 2" })).toContainText("10,00 m");
  await page.screenshot({ path: `${OUT}/prancha-3-medidas.png` });

  // Selecionar e mover a parede, depois desfazer
  await page.keyboard.press("v");
  const parede = await paraTela(page, 5, 7);
  await page.mouse.click(parede.x, parede.y);
  await expect(page.getByRole("tab", { name: /Seleção \(1\)/ })).toBeVisible();
  await page.mouse.move(parede.x, parede.y);
  await page.mouse.down();
  await page.mouse.move(parede.x + 40, parede.y, { steps: 5 });
  await page.mouse.move(parede.x + 80, parede.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/prancha-4-movida.png` });
  await expect(page.getByRole("button", { name: "Desfazer" })).toBeEnabled();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Delete");
  await expect(page.locator(".prancha-canvas")).toHaveAttribute("data-objetos", "18");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".prancha-canvas")).toHaveAttribute("data-objetos", "19");

  // Assistente: contar pilares pelos rótulos
  await page.getByRole("tab", { name: /Assistente/ }).click();
  await page.getByRole("button", { name: "Ver prévia" }).click();
  await expect(page.getByRole("status").filter({ hasText: "6 ocorrência" })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar" }).click();
  await page.getByRole("tab", { name: /Medições/ }).click();
  await expect(page.getByRole("article", { name: "Medição 3" })).toContainText("6 un");

  // Janela: da esquerda para a direita pega o que está inteiro dentro
  await page.keyboard.press("v");
  const a = await paraTela(page, -1, 11), b = await paraTela(page, 4, 9);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.screenshot({ path: `${OUT}/prancha-5-janela.png` });
  await page.mouse.up();
  await expect(page.getByRole("tab", { name: /Seleção \(\d+\)/ })).toBeVisible();
  console.log("seleção janela:", await page.getByRole("tab", { name: /Seleção/ }).innerText());

  // Desenhar uma nuvem de revisão e uma cota
  await page.keyboard.press("n");
  const n1 = await paraTela(page, 12, 3), n2 = await paraTela(page, 17, 7);
  await page.mouse.click(n1.x, n1.y);
  await page.mouse.click(n2.x, n2.y);
  await page.keyboard.press("d");
  const c1 = await paraTela(page, 0, -1.5), c2 = await paraTela(page, 20, -1.5);
  await page.mouse.click(c1.x, c1.y);
  await page.mouse.click(c2.x, c2.y);
  // Zoom com a roda
  const centro = await paraTela(page, 10, 5);
  await page.mouse.move(centro.x, centro.y);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/prancha-6-anotada-zoom.png` });
  await page.keyboard.press("f");

  // Salvar versão
  await page.getByRole("button", { name: "Salvar versão" }).click();
  await expect(page.getByText("Versão salva neste navegador")).toBeVisible();
  await page.getByRole("tab", { name: /Versões/ }).click();
  await expect(page.getByText(/objetos · 3 medições/)).toBeVisible();
  await page.screenshot({ path: `${OUT}/prancha-7-final.png` });
  console.log("erros de console:", erros);
});

test("prancha no celular", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await simularApi(page, rotasExtras);
  await entrar(page);
  await page.goto("/pranchas");
  await page.getByRole("button", { name: "Abrir prancha fictícia de exemplo" }).click();
  await page.locator(".prancha-canvas[data-pronto]").waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/prancha-8-celular.png` });
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  console.log("altura do documento no celular:", docH);
});
