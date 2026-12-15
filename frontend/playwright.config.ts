import { defineConfig, devices } from "@playwright/test";

const PORTA = 3100;

export default defineConfig({
  testDir: "./e2e",
  testIgnore: "**/*.unidade.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORTA}`,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run build && npx next start --hostname 127.0.0.1 --port ${PORTA}`,
    url: `http://127.0.0.1:${PORTA}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_API_URL: "http://api.traco.e2e",
      NEXT_PUBLIC_MICROSOFT_CLIENT_ID: "00000000-0000-4000-8000-000000000001",
      NEXT_PUBLIC_FIREBASE_API_KEY: "chave-e2e",
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "traco-e2e",
    },
  },
});
