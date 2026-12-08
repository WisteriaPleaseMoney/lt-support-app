// ============================================================
// LT会サポート 結合テスト
// ------------------------------------------------------------
// 実際の Supabase に対して REST API 経由で検証する。
//
// 検証観点：
//   A. anon（未ログイン）で4テーブルが読み取れる（参加者用ページの前提）
//   B. anon では書き込みが拒否される（認証式の要）
//   C. anon では Storage へアップロードできない
//   D. テスト用管理者でログインできる（TEST_EMAIL / TEST_PASSWORD がある場合のみ）
//   E. ログイン後に メンバー登録→開催回作成→編集→発表登録→参加記録→
//      参照（join）→開催回削除（cascade確認）までの一連の流れが成立する
//   F. ログイン後に Storage へアップロード→削除ができる
//
// 接続情報は config.js から読む。環境変数 SUPABASE_URL /
// SUPABASE_ANON_KEY があればそちらを優先する。
// テストデータは接頭辞 "__ci_test__" を付け、終了時に必ず削除する。
// ============================================================

import { readFileSync } from "node:fs";

let url = process.env.SUPABASE_URL;
let key = process.env.SUPABASE_ANON_KEY;
if (!url || !key) {
  const config = readFileSync(new URL("../config.js", import.meta.url), "utf8");
  url = url || config.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1];
  key = key || config.match(/SUPABASE_ANON_KEY:\s*"([^"]+)"/)?.[1];
}
if (!url || !key || url.includes("YOUR_") || key.includes("YOUR_") || url.includes("xxxxxxxxxxxx")) {
  console.error("FAIL: Supabase の接続情報が未設定です");
  process.exit(1);
}

const PREFIX = "__ci_test__";
let failures = 0;
function check(name, cond, detail = "") {
  if (cond) console.log(`OK   ${name}`);
  else { console.error(`FAIL ${name} ${detail}`); failures++; }
}

async function api(path, { token = key, method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

// ---------- A: anon 読み取り ----------
for (const t of ["members", "events", "talks", "attendances"]) {
  const r = await api(`/rest/v1/${t}?select=*&limit=1`);
  check(`A anon read ${t}`, r.status === 200, `status=${r.status} ${r.text.slice(0, 120)}`);
}

// ---------- B: anon 書き込み拒否 ----------
{
  const r = await api("/rest/v1/members", {
    method: "POST",
    body: { name: `${PREFIX}intruder` },
  });
  check("B anon insert denied", r.status === 401 || r.status === 403, `status=${r.status}`);
}

// ---------- C: anon Storage アップロード拒否 ----------
{
  const res = await fetch(`${url}/storage/v1/object/slides/${PREFIX}probe.txt`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "text/plain" },
    body: "probe",
  });
  check("C anon storage upload denied", res.status !== 200, `status=${res.status}`);
  // 万一作られていたら掃除（失敗しても無視）
  await fetch(`${url}/storage/v1/object/slides/${PREFIX}probe.txt`, {
    method: "DELETE",
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  }).catch(() => {});
}

// ---------- D/E/F: 管理者フロー ----------
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!email || !password) {
  console.log("SKIP D/E/F: TEST_EMAIL / TEST_PASSWORD が未設定のため管理者フローは未実施");
} else {
  const login = await api("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: { email, password },
  });
  const token = login.json?.access_token;
  check("D admin login", login.status === 200 && !!token, `status=${login.status}`);

  if (token) {
    let memberId = null, eventId = null;
    try {
      // メンバー登録
      const m = await api("/rest/v1/members", {
        token, method: "POST", body: { name: `${PREFIX}member` },
      });
      check("E create member", m.status === 201 && m.json?.[0]?.id, `status=${m.status}`);
      memberId = m.json?.[0]?.id;

      // 開催回作成
      const e = await api("/rest/v1/events", {
        token, method: "POST",
        body: { title: `${PREFIX}event`, event_date: "2030-01-01", memo: "integration test" },
      });
      check("E create event", e.status === 201 && e.json?.[0]?.id, `status=${e.status}`);
      eventId = e.json?.[0]?.id;

      // 開催回編集
      const upd = await api(`/rest/v1/events?id=eq.${eventId}`, {
        token, method: "PATCH", body: { title: `${PREFIX}event-edited` },
      });
      check("E update event", upd.status === 200 && upd.json?.[0]?.title === `${PREFIX}event-edited`,
        `status=${upd.status}`);

      // 発表登録
      const t = await api("/rest/v1/talks", {
        token, method: "POST",
        body: { event_id: eventId, member_id: memberId, theme: `${PREFIX}theme` },
      });
      check("E create talk", t.status === 201, `status=${t.status}`);

      // 参加記録
      const a = await api("/rest/v1/attendances", {
        token, method: "POST", body: { event_id: eventId, member_id: memberId },
      });
      check("E create attendance", a.status === 201, `status=${a.status}`);

      // join 参照（詳細画面・参加者ページの読み方）
      const j = await api(
        `/rest/v1/talks?select=theme,members(name),events(title)&event_id=eq.${eventId}`, { token });
      check("E join read talks",
        j.status === 200 && j.json?.[0]?.members?.name === `${PREFIX}member` &&
        j.json?.[0]?.events?.title === `${PREFIX}event-edited`,
        `status=${j.status} ${JSON.stringify(j.json).slice(0, 160)}`);

      // F: Storage アップロード→削除
      const up = await fetch(`${url}/storage/v1/object/slides/${eventId}/${PREFIX}slide.txt`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
        body: "dummy slide",
      });
      check("F admin storage upload", up.status === 200, `status=${up.status}`);
      const del = await fetch(`${url}/storage/v1/object/slides/${eventId}/${PREFIX}slide.txt`, {
        method: "DELETE",
        headers: { apikey: key, Authorization: `Bearer ${token}` },
      });
      check("F admin storage delete", del.status === 200, `status=${del.status}`);

      // 開催回削除 → 発表・参加記録が cascade で消えること
      const de = await api(`/rest/v1/events?id=eq.${eventId}`, { token, method: "DELETE" });
      check("E delete event", de.status === 200, `status=${de.status}`);
      const left = await api(`/rest/v1/talks?select=id&event_id=eq.${eventId}`, { token });
      check("E cascade talks removed", left.status === 200 && left.json?.length === 0,
        `remaining=${JSON.stringify(left.json)}`);
      eventId = null;
    } finally {
      // 後片付け（途中で失敗してもテストデータを残さない）
      if (eventId) await api(`/rest/v1/events?id=eq.${eventId}`, { token, method: "DELETE" });
      if (memberId) await api(`/rest/v1/members?id=eq.${memberId}`, { token, method: "DELETE" });
    }
  }
}

console.log(failures === 0 ? "\nALL INTEGRATION TESTS PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
