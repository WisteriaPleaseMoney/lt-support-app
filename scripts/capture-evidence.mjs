// ============================================================
// 参加者ページのレイアウト証跡取得スクリプト
// ------------------------------------------------------------
// 実データ表示と、表示崩れを炙り出すためのダミーデータ表示
// （API応答を差し替え、本番DBには触れない）の両方を、
// 複数の画面幅・配色でスクリーンショットに残す。
// 実行: node scripts/capture-evidence.mjs <baseURL> <outDir>
// ============================================================

import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const baseURL = process.argv[2] || "http://127.0.0.1:8901";
const outDir = process.argv[3] || "evidence";
mkdirSync(outDir, { recursive: true });

// 取得環境から Google Fonts へ直接届かない場合に備え、
// ローカルに用意した fonts.css があれば差し替える（任意）。
const fontsCssPath = process.env.FONTS_CSS;
const fontsCss = fontsCssPath && existsSync(fontsCssPath) ? readFileSync(fontsCssPath, "utf8") : null;
// CDNへ届かない環境向け：Supabase UMDをローカル配布に差し替える（任意）
const supabaseJsPath = process.env.SUPABASE_JS;
const supabaseJs = supabaseJsPath && existsSync(supabaseJsPath) ? readFileSync(supabaseJsPath, "utf8") : null;
const metrics = {};

// ---- ダミーデータ（長いタイトル・多数の発表・長い名前で崩れを見る） ----
const dummyEvents = [
  { id: "e1", event_date: "2026-12-05", title: "第42回 LT会 〜年末スペシャル拡大版・今年の学びを全部話す会〜", memo: "忘年会LT", created_at: "2026-12-01T00:00:00Z" },
  { id: "e2", event_date: "2026-11-14", title: "第41回 LT会", memo: "", created_at: "2026-11-01T00:00:00Z" },
  { id: "e3", event_date: "2026-10-24", title: "第40回 LT会", memo: "", created_at: "2026-10-01T00:00:00Z" },
];
const longTheme = "KubernetesのPodDisruptionBudgetとHorizontalPodAutoscalerを組み合わせた本番運用での学び：障害対応の現場から得た知見の共有";
const dummyTalks = [
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`, event_id: "e1", member_id: `m${i % 3}`,
    theme: i === 1 ? longTheme : `発表テーマその${i + 1}`,
    file_path: i % 2 ? `e1/t${i}/slides.pdf` : null,
    file_name: i % 2 ? `発表資料_${i + 1}.pdf` : null,
    created_at: `2026-12-05T10:0${i}:00Z`,
    members: { name: ["ちーたん", "とても長いハンドルネームの参加者さん", "たろう"][i % 3] },
  })),
  { id: "t9", event_id: "e2", member_id: "m0", theme: "前回の発表", file_path: null, file_name: null, created_at: "2026-11-14T10:00:00Z", members: { name: "ちーたん" } },
];
const dummyMembers = Array.from({ length: 12 }, (_, i) => ({
  id: `m${i}`, name: i === 1 ? "とても長いハンドルネームの参加者さん" : `メンバー${i + 1}`, created_at: "2026-01-01T00:00:00Z",
}));
const dummyAttendances = dummyMembers.map((m, i) => ({ member_id: m.id, event_id: "e1", id: `a${i}` }));

async function stubApi(page) {
  await page.route("**/rest/v1/**", async (route) => {
    const url = route.request().url();
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.includes("/events")) return json(dummyEvents);
    if (url.includes("/talks")) {
      if (url.includes("select=member_id") || url.includes("select=*%2Cmembers") === false && url.includes("member_id") && !url.includes("members%28name%29") && !url.includes("members(name)")) {
        // ランキング用の member_id のみ取得
        if (url.includes("select=member_id")) return json(dummyTalks.map((t) => ({ member_id: t.member_id })));
      }
      return json(dummyTalks);
    }
    if (url.includes("/members")) return json(dummyMembers);
    if (url.includes("/attendances")) return json(dummyAttendances);
    return json([]);
  });
}

const browser = await chromium.launch();
async function shot(name, { width, height, scheme = "dark", dummy = false, ranking = false, fullPage = true }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    locale: "ja-JP",
  });
  const page = await ctx.newPage();
  if (fontsCss) {
    await page.route("**://fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: fontsCss }));
  }
  if (supabaseJs) {
    await page.route("**://cdn.jsdelivr.net/npm/@supabase/supabase-js@2**", (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: supabaseJs }));
  }
  if (dummy) await stubApi(page);
  await page.goto(`${baseURL}/index.html`);
  await page.waitForTimeout(1200);
  if (ranking) {
    await page.locator('[data-vtab="ranking"]').click();
    await page.locator("#view-member-table").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage });
  // レイアウト計測（はみ出し・幅・フッター位置などの客観証跡）
  metrics[name] = await page.evaluate(() => {
    const rect = (el) => el ? el.getBoundingClientRect() : null;
    const header = document.querySelector("header");
    const main = document.querySelector("main");
    const tabs = document.querySelector(".tabs");
    const footer = document.querySelector("footer");
    const table = document.querySelector("#view-member-table");
    const doc = document.documentElement;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: doc.scrollWidth,
      horizontalOverflow: doc.scrollWidth > window.innerWidth,
      bodyScrollHeight: document.body.scrollHeight,
      headerWidth: rect(header)?.width,
      mainWidth: rect(main)?.width,
      tabsWidth: rect(tabs)?.width,
      footerBottom: rect(footer)?.bottom,
      footerAtViewportBottom: Math.abs((rect(footer)?.bottom ?? 0) - Math.max(window.innerHeight, document.body.scrollHeight)) <= 1,
      tableClientWidth: table?.clientWidth,
      tableScrollWidth: table?.scrollWidth,
      tableOverflow: table ? table.scrollWidth > table.clientWidth : null,
      warningVisible: !document.querySelector("#setup-warning")?.classList.contains("hidden"),
    };
  });
  await ctx.close();
  console.log("captured:", name);
}

// 実データ
await shot("real-desktop1920-dark", { width: 1920, height: 1080 });
await shot("real-desktop1920-light", { width: 1920, height: 1080, scheme: "light" });
await shot("real-mobile390-dark", { width: 390, height: 844 });
await shot("real-ranking-desktop-dark", { width: 1920, height: 1080, ranking: true });
// ダミーデータ（崩れ炙り出し）
await shot("dummy-desktop1920-dark", { width: 1920, height: 1080, dummy: true });
await shot("dummy-mobile390-dark", { width: 390, height: 844, dummy: true });
await shot("dummy-ranking-mobile390-dark", { width: 390, height: 844, dummy: true, ranking: true });
await shot("dummy-desktop1366-light", { width: 1366, height: 768, dummy: true, scheme: "light" });

await browser.close();
writeFileSync(`${outDir}/metrics.json`, JSON.stringify(metrics, null, 2));
console.log("done");
