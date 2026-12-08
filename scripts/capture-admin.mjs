// ============================================================
// 管理画面（ログイン画面＋ログイン後クローム）のレイアウト証跡取得
// ------------------------------------------------------------
// ログイン画面は実物そのまま、ログイン後クロームは偽セッションを
// localStorage に差し込んで表示する（APIは401になるが、ヘッダー・
// タブ・フォーム類のレイアウト確認が目的。本番DBには触れない）。
// 実行: node scripts/capture-admin.mjs <baseURL> <outDir>
// ============================================================

import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const baseURL = process.argv[2] || "http://127.0.0.1:8901";
const outDir = process.argv[3] || "evidence-admin";
mkdirSync(outDir, { recursive: true });

const fontsCssPath = process.env.FONTS_CSS;
const fontsCss = fontsCssPath && existsSync(fontsCssPath) ? readFileSync(fontsCssPath, "utf8") : null;
const supabaseJsPath = process.env.SUPABASE_JS;
const supabaseJs = supabaseJsPath && existsSync(supabaseJsPath) ? readFileSync(supabaseJsPath, "utf8") : null;

const metrics = {};
const browser = await chromium.launch();

async function basePage(ctx) {
  const page = await ctx.newPage();
  if (fontsCss) {
    await page.route("**://fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: fontsCss }));
  }
  if (supabaseJs) {
    await page.route("**://cdn.jsdelivr.net/npm/@supabase/supabase-js@2**", (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: supabaseJs }));
  }
  return page;
}

function fakeSessionScript() {
  const payload = { sub: "00000000-0000-0000-0000-000000000000", email: "chidorakue@gmail.com", role: "authenticated" };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.fakesignature`;
  const session = {
    access_token: jwt,
    refresh_token: "fake-refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: 3600,
    token_type: "bearer",
    user: { id: payload.sub, email: payload.email, role: "authenticated", aud: "authenticated" },
  };
  localStorage.setItem("sb-lphfnccauwgpksafbxdm-auth-token", JSON.stringify(session));
}

async function collectMetrics(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    // 改行が起きているテキスト要素を炙り出す：行ボックスが2つ以上ある要素を列挙
    const wrapped = [];
    const els = document.querySelectorAll("button, .tab, th, .link-btn, h1, h2, .subtitle, footer p, label");
    els.forEach((el) => {
      if (el.offsetParent === null) return; // 非表示は除外
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set();
      for (const r of range.getClientRects()) lines.add(Math.round(r.top));
      if (lines.size > 1) {
        wrapped.push({ tag: el.tagName, cls: el.className, text: el.textContent.trim().slice(0, 40), lines: lines.size });
      }
    });
    return {
      innerWidth: window.innerWidth,
      horizontalOverflow: doc.scrollWidth > window.innerWidth,
      docScrollWidth: doc.scrollWidth,
      wrapped,
    };
  });
}

async function shot(name, { width, height, scheme = "dark", loggedIn = false, openMagic = false }) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: "ja-JP" });
  const page = await basePage(ctx);
  if (loggedIn) await page.addInitScript(fakeSessionScript);
  await page.goto(`${baseURL}/admin.html`);
  await page.waitForTimeout(1200);
  if (openMagic) {
    await page.locator("#magiclink-toggle").click();
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
  metrics[name] = await collectMetrics(page);
  await ctx.close();
  console.log("captured:", name);
}

// ログイン画面
await shot("login-desktop1920-dark", { width: 1920, height: 1080 });
await shot("login-desktop1920-light", { width: 1920, height: 1080, scheme: "light" });
await shot("login-mobile390-dark", { width: 390, height: 844 });
await shot("login-mobile390-magic-dark", { width: 390, height: 844, openMagic: true });
await shot("login-desktop1366-light", { width: 1366, height: 768, scheme: "light" });
// ログイン後クローム（ヘッダー・タブ・開催回フォーム）
await shot("app-desktop1920-dark", { width: 1920, height: 1080, loggedIn: true });
await shot("app-mobile390-dark", { width: 390, height: 844, loggedIn: true });

await browser.close();
writeFileSync(`${outDir}/metrics.json`, JSON.stringify(metrics, null, 2));
console.log("done");
