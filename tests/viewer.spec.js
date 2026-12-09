// ============================================================
// 参加者用ページ（index.html）の E2E テスト
// ログイン不要で開けること、タブ切り替え、検索欄、
// フッターの権利表記を確認する（データ内容には依存しない）。
// ============================================================

import { test, expect } from "@playwright/test";

test.describe("参加者用ページ", () => {
  test("ページが開けて見出しとタブが表示される", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.getByRole("heading", { name: /LT会サポート/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /開催回と発表/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /ランキング/ })).toBeVisible();
  });

  test("タブでランキングに切り替えられる", async ({ page }) => {
    await page.goto("/index.html");
    await page.getByRole("button", { name: /ランキング/ }).click();
    await expect(page.locator("#view-attend-table")).toBeVisible();
    await expect(page.locator("#vtab-events")).toBeHidden();
    await page.getByRole("button", { name: /開催回と発表/ }).click();
    await expect(page.locator("#vtab-events")).toBeVisible();
    await expect(page.locator("#vtab-ranking")).toBeHidden();
  });

  test("タブで「LTってなに？」に切り替えられる", async ({ page }) => {
    await page.goto("/index.html");
    await page.getByRole("button", { name: /LTってなに/ }).click();
    await expect(page.locator("#vtab-about")).toBeVisible();
    await expect(page.locator("#vtab-about")).toContainText("ライトニングトーク");
    await expect(page.locator("#vtab-events")).toBeHidden();
  });

  test("検索欄に入力できる", async ({ page }) => {
    await page.goto("/index.html");
    const search = page.locator("#view-search");
    await expect(search).toBeVisible();
    await search.fill("テスト");
    await expect(search).toHaveValue("テスト");
  });

  test("フッターに権利表記とGitHubへのリンクがある", async ({ page }) => {
    await page.goto("/index.html");
    const footer = page.locator("footer");
    await expect(footer).toContainText("© 2026");
    await expect(
      footer.getByRole("link", { name: "WisteriaPleaseMoney" })
    ).toHaveAttribute("href", "https://github.com/WisteriaPleaseMoney");
  });

  test("未ログインではログイン・新規登録ボタンが見える", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.getByRole("button", { name: /ログイン/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /新規登録/ })).toBeVisible();
    // 参加表明や発表登録の操作は未ログインでは出ない
    await expect(page.locator("#view-events")).not.toContainText("参加する");
  });

  test("読み込みエラーが表示されない", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.locator("#view-events")).not.toContainText("読み込みに失敗しました");
  });
});
