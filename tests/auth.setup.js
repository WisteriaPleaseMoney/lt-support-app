// ============================================================
// 管理者テスト用のログイン状態（storageState）を用意する。
// ------------------------------------------------------------
// マジックリンクは自動テストに向かないため、テスト用管理者は
// パスワード方式で Supabase Auth にログインし、得られたセッションを
// supabase-js と同じ形式で localStorage に保存する。
// TEST_EMAIL / TEST_PASSWORD が未設定なら空の状態を作り、
// 管理者テスト側はスキップされる。
// ============================================================

import { test as setup, request } from "@playwright/test";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const STATE_PATH = "tests/.auth/admin.json";
const baseURL =
  process.env.E2E_BASE_URL ||
  "https://wisteriapleasemoney.github.io/lt-support-app";

function readConfig() {
  const config = readFileSync(new URL("../js/config.js", import.meta.url), "utf8");
  return {
    url: process.env.SUPABASE_URL || config.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1],
    key: process.env.SUPABASE_ANON_KEY || config.match(/SUPABASE_ANON_KEY:\s*"([^"]+)"/)?.[1],
  };
}

setup("管理者セッションを用意する", async () => {
  const email = process.env.TEST_EMAIL;
  const password = process.env.TEST_PASSWORD;
  const origin = new URL(baseURL).origin;

  let localStorageEntries = [];
  if (email && password) {
    const { url, key } = readConfig();
    const ctx = await request.newContext();
    const res = await ctx.post(`${url}/auth/v1/token?grant_type=password`, {
      headers: { apikey: key, "Content-Type": "application/json" },
      data: { email, password },
    });
    if (res.ok()) {
      const session = await res.json();
      const ref = new URL(url).hostname.split(".")[0];
      localStorageEntries = [
        { name: `sb-${ref}-auth-token`, value: JSON.stringify(session) },
      ];
    } else {
      console.warn(`auth setup: ログインに失敗しました (status=${res.status()})`);
    }
    await ctx.dispose();
  } else {
    console.warn("auth setup: TEST_EMAIL / TEST_PASSWORD 未設定のため管理者テストはスキップされます");
  }

  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(
    STATE_PATH,
    JSON.stringify(
      { cookies: [], origins: [{ origin, localStorage: localStorageEntries }] },
      null,
      2
    )
  );
});
