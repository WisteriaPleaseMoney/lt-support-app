// ============================================================
// 管理画面（ログイン後）のレイアウト証跡取得
// ------------------------------------------------------------
// 偽セッション＋REST応答スタブでログイン後の各画面を表示する。
// 本番DBには触れない。長い名前・タイトルで崩れを炙り出す。
// 実行: node scripts/capture-admin-app.mjs <baseURL> <outDir>
// ============================================================

import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const baseURL = process.argv[2] || "http://127.0.0.1:8901";
const outDir = process.argv[3] || "evidence-admin-app";
mkdirSync(outDir, { recursive: true });

const fontsCssPath = process.env.FONTS_CSS;
const fontsCss = fontsCssPath && existsSync(fontsCssPath) ? readFileSync(fontsCssPath, "utf8") : null;
const supabaseJsPath = process.env.SUPABASE_JS;
const supabaseJs = supabaseJsPath && existsSync(supabaseJsPath) ? readFileSync(supabaseJsPath, "utf8") : null;

const USER = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "chidorakue@gmail.com",
  role: "authenticated",
  aud: "authenticated",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const JWT = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, email: USER.email, role: "authenticated", exp: 1999999999 })}.fakesig`;
const SESSION = {
  access_token: JWT, refresh_token: "fake-refresh-token",
  expires_at: 1999999999, expires_in: 3600, token_type: "bearer", user: USER,
};

const members = Array.from({ length: 12 }, (_, i) => ({
  id: `m${i}`, name: i === 1 ? "とても長いハンドルネームの参加者さん" : `メンバー${i + 1}`,
  created_at: "2026-01-01T00:00:00Z",
}));
const events = [
  { id: "e1", event_date: "2026-12-05", title: "第42回 LT会 〜年末スペシャル拡大版・今年の学びを全部話す会〜", memo: "忘年会LT。開始は19時から、終了後に懇親会あり。", created_at: "2026-12-01T00:00:00Z" },
  { id: "e2", event_date: "2026-11-14", title: "第41回 LT会", memo: "", created_at: "2026-11-01T00:00:00Z" },
  { id: "e3", event_date: "2026-10-24", title: "第40回 LT会", memo: "通常回", created_at: "2026-10-01T00:00:00Z" },
];
const longTheme = "KubernetesのPodDisruptionBudgetとHorizontalPodAutoscalerを組み合わせた本番運用での学び：障害対応の現場から得た知見の共有";
const talks = [
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`, event_id: "e1", member_id: `m${i % 3}`,
    theme: i === 1 ? longTheme : `発表テーマその${i + 1}`,
    file_path: i % 2 ? `e1/t${i}/slides.pdf` : null,
    file_name: i % 2 ? `発表資料_${i + 1}.pdf` : null,
    created_at: `2026-12-05T10:0${i}:00Z`,
    members: { name: members[i % 3].name },
    events: { title: events[0].title, event_date: events[0].event_date },
  })),
  { id: "t9", event_id: "e2", member_id: "m0", theme: "前回の発表", file_path: null, file_name: null, created_at: "2026-11-14T10:00:00Z", members: { name: members[0].name }, events: { title: events[1].title, event_date: events[1].event_date } },
];
const attendances = members.slice(0, 8).map((m, i) => ({ id: `a${i}`, member_id: m.id, event_id: "e1" }));

const metrics = {};
const browser = await chromium.launch();

async function setup(page) {
  if (fontsCss) {
    await page.route("**://fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: fontsCss }));
  }
  if (supabaseJs) {
    await page.route("**://cdn.jsdelivr.net/npm/@supabase/supabase-js@2**", (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: supabaseJs }));
  }
  await page.addInitScript((session) => {
    localStorage.setItem("sb-lphfnccauwgpksafbxdm-auth-token", JSON.stringify(session));
  }, SESSION);
  await page.route("**/auth/v1/**", async (route) => {
    const url = route.request().url();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.includes("/user")) return json(USER);
    if (url.includes("/token")) return json(SESSION);
    return json({});
  });
  await page.route("**/rest/v1/**", async (route) => {
    const url = route.request().url();
    const req = route.request();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() !== "GET") return json({}, 201);
    if (url.includes("/events")) return json(events);
    if (url.includes("/members")) return json(members);
    if (url.includes("/attendances")) {
      if (url.includes("select=member_id") && !url.includes("event_id")) return json(attendances.map((a) => ({ member_id: a.member_id })));
      return json(attendances);
    }
    if (url.includes("/talks")) {
      if (url.includes("head=true") || req.headers()["prefer"]?.includes("count")) {
        return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": "0-0/3" }, body: "" });
      }
      if (url.includes("select=member_id")) return json(talks.map((t) => ({ member_id: t.member_id })));
      if (url.includes("event_id=eq.e1")) return json(talks.filter((t) => t.event_id === "e1"));
      return json(talks);
    }
    return json([]);
  });
}

async function collect(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return {
      innerWidth: window.innerWidth,
      horizontalOverflow: doc.scrollWidth > window.innerWidth,
      docScrollWidth: doc.scrollWidth,
      loginVisible: !document.querySelector("#login-view")?.classList.contains("hidden"),
    };
  });
}

async function shot(name, { width, height, scheme = "dark", view = "events" }) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: "ja-JP" });
  const page = await ctx.newPage();
  await setup(page);
  await page.goto(`${baseURL}/admin.html`);
  await page.waitForTimeout(1500);
  if (view === "detail") {
    await page.locator("#event-list li").first().click().catch(() => {});
    await page.waitForTimeout(800);
  } else if (view === "members") {
    await page.locator('[data-tab="members"]').click();
    await page.waitForTimeout(600);
  } else if (view === "history") {
    await page.locator('[data-tab="history"]').click();
    await page.waitForTimeout(600);
  }
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
  metrics[name] = await collect(page);
  await ctx.close();
  console.log("captured:", name, "loginVisible:", metrics[name].loginVisible);
}

await shot("events-desktop1920-dark", { width: 1920, height: 1080 });
await shot("events-mobile390-dark", { width: 390, height: 844 });
await shot("detail-desktop1920-dark", { width: 1920, height: 1080, view: "detail" });
await shot("detail-mobile390-dark", { width: 390, height: 844, view: "detail" });
await shot("members-desktop1920-dark", { width: 1920, height: 1080, view: "members" });
await shot("members-mobile390-dark", { width: 390, height: 844, view: "members" });
await shot("history-desktop1920-dark", { width: 1920, height: 1080, view: "history" });
await shot("history-mobile390-dark", { width: 390, height: 844, view: "history" });
await shot("events-desktop1366-light", { width: 1366, height: 768, scheme: "light" });

await browser.close();
writeFileSync(`${outDir}/metrics.json`, JSON.stringify(metrics, null, 2));
console.log("done");
