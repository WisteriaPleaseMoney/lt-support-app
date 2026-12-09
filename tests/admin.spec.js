// ============================================================
// 管理者用ページ（admin.html）の E2E テスト
// ------------------------------------------------------------
// auth.setup.js が用意したログイン状態で開き、
//   開催回の作成（flatpickrで日付選択）→ 詳細を開く → 編集
//   → 削除、参加者タブで編集カードが開くこと
// を画面操作で検証する。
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
  const config = readFileSync(new URL("../js/config.js", import.meta.url), "utf8");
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
  const list = await ctx.get(
    `${url}/rest/v1/events?select=id&title=like.${PREFIX}*`
  ).then((r) => r.json()).catch(() => []);
  for (const row of Array.isArray(list) ? list : []) {
    await ctx.delete(`${url}/rest/v1/events?id=eq.${row.id}`).catch(() => {});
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

  test("参加者タブで一覧と編集・削除ボタンが表示される", async ({ page }) => {
    await page.goto("/admin.html");
    await page.getByRole("button", { name: /参加者/ }).click();
    await expect(page.locator("#member-table")).toBeVisible();
    // 登録フォームは廃止されていること
    await expect(page.locator("#member-name")).toHaveCount(0);
    await expect(page.locator("#member-form")).toHaveCount(0);
    // 自分（管理者）の行に編集ボタンがあること（削除は実行しない）
    const ownRow = page.locator("#member-table tbody tr").first();
    await expect(ownRow.getByRole("button", { name: "編集" })).toBeVisible();
    await expect(ownRow.getByRole("button", { name: "削除" })).toBeVisible();
    // 編集カードが開くこと
    await ownRow.getByRole("button", { name: "編集" }).click();
    await expect(page.locator("#participant-edit-card")).toBeVisible();
    await expect(page.locator("#pedit-name")).not.toHaveValue("");
    await page.locator("#pedit-cancel").click();
    await expect(page.locator("#participant-edit-card")).toBeHidden();
  });
});
