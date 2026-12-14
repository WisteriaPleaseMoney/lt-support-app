// ============================================================
// Playwright E2E テスト設定
// ------------------------------------------------------------
// 既定では公開済みサイト（GitHub Pages）を対象に実行する。
// E2E_BASE_URL を指定すればローカルサーバー等にも向けられる。
// 管理者テストは auth.setup.js が用意する storageState を使う。
// ============================================================

import { defineConfig } from "@playwright/test";

const baseURL =
  process.env.E2E_BASE_URL ||
  "https://wisteriapleasemoney.github.io/lt-support-app";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : "list",
  use: {
    baseURL,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.js/ },
    { name: "viewer", testMatch: /viewer\.spec\.js/ },
    {
      name: "admin",
      testMatch: /admin\.spec\.js/,
      dependencies: ["setup"],
      use: { storageState: "tests/.auth/admin.json" },
    },
  ],
});
