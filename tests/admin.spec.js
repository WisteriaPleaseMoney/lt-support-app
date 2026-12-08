// ============================================================
// 管理者用ページ（admin.html）の E2E テスト
// ------------------------------------------------------------
// auth.setup.js が用意したログイン状態で開き、
//   開催回の作成（flatpickrで日付選択）→ 詳細を開く → 編集
//   → 削除、メンバーの登録 → 削除
// を画面操作だけで一気通貫に検証する。
// テストデータは接頭辞 "__ci_test__" を付け、最後にAPIで掃除する。
// ログイン状態が用意できなかった場合はすべてスキップする。
// ============================================================

import { test, expect, request } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";

const PREFIX = "__ci_test__";
const statePath = "tests/.auth/admin.json";
const hasSession =
  existsSync(statePath) &&
  (JSON.parse(readFileSync(statePath, "utf8")).origins?.[0]?.localStorage?.length ?? 0) > 0;

function readConfig() {
  const config = readFileSync(new URL("../config.js", import.meta.url), "utf8");
  return {
    url: process.env.SUPABASE_URL || config.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1],
    key: process.env.SUPABASE_ANON_KEY || config.match(/SUPABASE_ANON_KEY:\s*"([^"]+)"/)?.[1],
  };
}

// テストで作ったデータを API から掃除する（画面操作が途中失敗しても残さない）
async function cleanup() {
  if (!hasSession) return;
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const tokenEntry = state.origins[0].localStorage[0];
  const token = JSON.parse(tokenEntry.value).access_token;
  const { url, key } = readConfig();
  const ctx = await request.newContext({
    extraHTTPHeaders: { apikey: key, Authorization: `Bearer ${token}` },
  });
  for (const table of ["events", "members"]) {
    const res = await ctx.get(
      `${url}/rest/v1/${table}?select=id&title=like.${PREFIX}*`
    ).catch(() => null);
    // members には title がないので name で引き直す
    const query = table === "members"
      ? `${url}/rest/v1/members?select=id&name=like.${PREFIX}*`
      : `${url}/rest/v1/events?select=id&title=like.${PREFIX}*`;
    const list = await ctx.get(query).then((r) => r.json()).catch(() => []);
    for (const row of Array.isArray(list) ? list : []) {
      await ctx.delete(`${url}/rest/v1/${table}?id=eq.${row.id}`).catch(() => {});
    }
    void res;
  }
  await ctx.dispose();
}

test.describe("管理者用ページ", () => {
  test.skip(!hasSession, "テスト用管理者のログイン状態が用意できていません");

  test.beforeEach(async ({ page }) => {
    page.on("dialog", (d) => d.accept());
  });

  test.afterAll(cleanup);

  test("ログイン状態で管理画面が開ける", async ({ page }) => {
    await page.goto("/admin.html");
    await expect(page.getByRole("button", { name: /開催回/ })).toBeVisible();
    await expect(page.locator("#login-view")).toBeHidden();
  });

  test("開催回を作成（カレンダーで日付選択）→編集→削除できる", async ({ page }) => {
    const title = `${PREFIX}E2E開催回`;
    const editedTitle = `${PREFIX}E2E開催回・編集後`;

    await page.goto("/admin.html");
    await expect(page.locator("#event-list")).not.toContainText("読み込み中");

    // 作成：日付は flatpickr のカレンダーから「15日」をクリックして選ぶ
    await page.locator("#event-date").click();
    await expect(page.locator(".flatpickr-calendar.open")).toBeVisible();
    await page.locator(".flatpickr-day:not(.prevMonthDay):not(.nextMonthDay)", { hasText: /^15$/ }).first().click();
    await page.locator("#event-title").fill(title);
    await page.getByRole("button", { name: /作成する/ }).click();
    await expect(page.locator("#event-list")).toContainText(title);

    // 詳細を開いて編集
    await page.locator("#event-list li", { hasText: title }).click();
    await expect(page.locator("#detail-title")).toHaveText(title);
    await page.locator("#edit-title").fill(editedTitle);
    await page.getByRole("button", { name: /変更を保存/ }).click();
    await expect(page.locator("#detail-title")).toHaveText(editedTitle);

    // 削除して一覧から消えること
    await page.getByRole("button", { name: /この開催回を削除/ }).click();
    await expect(page.locator("#event-list")).not.toContainText(editedTitle);
  });

  test("メンバーを登録→削除できる", async ({ page }) => {
    const name = `${PREFIX}E2Eメンバー`;
    await page.goto("/admin.html");
    await page.getByRole("button", { name: /メンバー/ }).click();
    await page.locator("#member-name").fill(name);
    await page.getByRole("button", { name: /登録する/ }).click();
    const row = page.locator("#member-table tbody tr", { hasText: name });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "削除" }).click();
    await expect(page.locator("#member-table tbody")).not.toContainText(name);
  });
});
