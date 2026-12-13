import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", browserName: "chromium", headless: true, viewport: { width: 390, height: 844 }, trace: "retain-on-failure", screenshot: "only-on-failure", video: "retain-on-failure" },
});
