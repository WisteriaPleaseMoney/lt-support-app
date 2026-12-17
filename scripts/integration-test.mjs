// ============================================================
// LT会サポート 結合テスト
// ------------------------------------------------------------
// 実際の Supabase に対して REST API 経由で検証する。
//
// 検証観点：
//   A. anon（未ログイン）で4テーブルが読み取れる（閲覧の前提）
//   B. anon では書き込みが拒否される
//   C. anon では Storage へアップロードできない
//   D. テスト用管理者でログインでき、管理者プロフィールがある
//   E. 管理者フロー：開催回作成→編集→削除（cascade確認）、
//      Storage へ自分のフォルダ配下にアップロード→削除
//   G. 参加者フロー：ログインIDで新規登録→プロフィール作成→
//      開催回作成は拒否される／自分の発表は登録できる／
//      他人の名前での発表登録は拒否される／参加表明の登録・取消／
//      Storage は自分のフォルダ配下だけ書ける
//
// 接続情報は環境変数 LT_TEST_SUPABASE_URL / LT_TEST_SUPABASE_ANON_KEY（CI）、
// ローカルでは SUPABASE_URL / SUPABASE_ANON_KEY か config.js から読む。
// テストデータは接頭辞 "__ci_test__" を付け、終了時に必ず削除する。
// 参加者テストで作った Auth ユーザーは API からは削除できないため、
// プロフィール（＝公開情報と発表・参加記録）を削除して残さない。
// ============================================================

import { readFileSync } from "node:fs";

// 接続先は テスト用 Supabase（LT_TEST_SUPABASE_URL / LT_TEST_SUPABASE_ANON_KEY）。
// 結合テストは書き込み・削除を伴うため、CI では本番へ絶対に向けない：
//   - CI（CI=true）で上記が未設定ならテストをスキップして正常終了する（本番にはフォールバックしない）
//   - ローカル実行時のみ、従来どおり SUPABASE_URL / SUPABASE_ANON_KEY、なければ config.js を使う
let url = process.env.LT_TEST_SUPABASE_URL;
let key = process.env.LT_TEST_SUPABASE_ANON_KEY;
if (!url || !key) {
  if (process.env.CI) {
    console.log("SKIP: LT_TEST_SUPABASE_URL / LT_TEST_SUPABASE_ANON_KEY が未設定のため結合テストをスキップします（本番には接続しません）");
    process.exit(0);
  }
  url = process.env.SUPABASE_URL;
  key = process.env.SUPABASE_ANON_KEY;
}
if (!url || !key) {
  const config = readFileSync(new URL("../js/config.js", import.meta.url), "utf8");
  url = url || config.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1];
  key = key || config.match(/SUPABASE_ANON_KEY:\s*"([^"]+)"/)?.[1];
}
if (!url || !key || url.includes("YOUR_") || key.includes("YOUR_") || url.includes("xxxxxxxxxxxx")) {
  console.error("FAIL: Supabase の接続情報が未設定です");
  process.exit(1);
}

const PREFIX = "__ci_test__";
const ID_DOMAIN = "id.ltsupport.local";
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

async function storage(path, { token, method = "POST", body = "dummy" } = {}) {
  if (method === "DELETE") {
    // Storage API の削除は DELETE /object/{bucket} に prefixes を渡す形式
    // （DELETE /object/{bucket}/{path} は 400 になる）
    return fetch(`${url}/storage/v1/object/slides`, {
      method: "DELETE",
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [path] }),
    });
  }
  return fetch(`${url}/storage/v1/object/slides/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
    body,
  });
}

// ---------- A: anon 読み取り ----------
for (const t of ["profiles", "events", "talks", "attendances"]) {
  const r = await api(`/rest/v1/${t}?select=*&limit=1`);
  check(`A anon read ${t}`, r.status === 200, `status=${r.status} ${r.text.slice(0, 120)}`);
}

// ---------- B: anon 書き込み拒否 ----------
{
  const r = await api("/rest/v1/events", {
    method: "POST",
    body: { title: `${PREFIX}intruder`, event_date: "2030-01-01" },
  });
  check("B anon insert denied", r.status === 401 || r.status === 403, `status=${r.status}`);
}

// ---------- C: anon Storage アップロード拒否 ----------
{
  const res = await storage(`${PREFIX}probe.txt`, { token: key });
  check("C anon storage upload denied", res.status !== 200, `status=${res.status}`);
  await storage(`${PREFIX}probe.txt`, { token: key, method: "DELETE" }).catch(() => {});
}

// ---------- D/E/G: 管理者＋参加者フロー ----------
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!email || !password) {
  console.log("SKIP D/E/G: TEST_EMAIL / TEST_PASSWORD が未設定のため未実施");
} else {
  const login = await api("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: { email, password },
  });
  const token = login.json?.access_token;
  const adminId = login.json?.user?.id;
  check("D admin login", login.status === 200 && !!token, `status=${login.status}`);

  if (token) {
    // 管理者プロフィール（移行SQLで作成されている前提）
    const prof = await api(`/rest/v1/profiles?id=eq.${adminId}&select=*`, { token });
    check("D admin profile is_admin",
      prof.status === 200 && prof.json?.[0]?.is_admin === true,
      `status=${prof.status} ${JSON.stringify(prof.json).slice(0, 120)}`);

    let eventId = null;
    let pToken = null, pId = null;
    const pLoginId = `${PREFIX.replaceAll("_", "")}${Date.now().toString(36)}`.slice(0, 20);
    try {
      // 開催回作成（管理者）
      const e = await api("/rest/v1/events", {
        token, method: "POST",
        body: { title: `${PREFIX}event`, event_date: "2030-01-01", theme: "integration test" },
      });
      check("E create event", e.status === 201 && e.json?.[0]?.id, `status=${e.status}`);
      eventId = e.json?.[0]?.id;

      // 開催回編集
      const upd = await api(`/rest/v1/events?id=eq.${eventId}`, {
        token, method: "PATCH", body: { title: `${PREFIX}event-edited` },
      });
      check("E update event", upd.status === 200 && upd.json?.[0]?.title === `${PREFIX}event-edited`,
        `status=${upd.status}`);

      // ---------- G: 参加者フロー ----------
      const signup = await api("/auth/v1/signup", {
        method: "POST",
        // パスワード要件（10文字以上＋英大文字・小文字・数字）に合わせる
        body: { email: `${pLoginId}@${ID_DOMAIN}`, password: "Ci-test-password-1" },
      });
      pToken = signup.json?.access_token;
      pId = signup.json?.user?.id;
      check("G participant signup (login ID)", signup.status === 200 && !!pToken,
        `status=${signup.status} ${signup.text.slice(0, 160)}`);

      if (pToken) {
        // プロフィール作成
        const pp = await api("/rest/v1/profiles", {
          token: pToken, method: "POST",
          body: { id: pId, display_name: `${PREFIX}participant` },
        });
        check("G create own profile", pp.status === 201, `status=${pp.status} ${pp.text.slice(0, 120)}`);

        // 管理者への自己昇格ができないこと
        const esc1 = await api(`/rest/v1/profiles?id=eq.${pId}`, {
          token: pToken, method: "PATCH", body: { is_admin: true },
        });
        const after = await api(`/rest/v1/profiles?id=eq.${pId}&select=is_admin`, { token: pToken });
        check("G cannot self-promote to admin",
          !(esc1.status === 200 && after.json?.[0]?.is_admin === true),
          `patch=${esc1.status} is_admin=${after.json?.[0]?.is_admin}`);

        // 開催回は作れない（管理者のみ）
        const pe = await api("/rest/v1/events", {
          token: pToken, method: "POST",
          body: { title: `${PREFIX}p-event`, event_date: "2030-01-02" },
        });
        check("G participant cannot create event", pe.status === 401 || pe.status === 403,
          `status=${pe.status}`);
        if (pe.status === 201 && pe.json?.[0]?.id) {
          await api(`/rest/v1/events?id=eq.${pe.json[0].id}`, { token, method: "DELETE" });
        }

        // 自分の発表は登録できる
        const tk = await api("/rest/v1/talks", {
          token: pToken, method: "POST",
          body: { event_id: eventId, user_id: pId, title: `${PREFIX}theme` },
        });
        check("G create own talk", tk.status === 201, `status=${tk.status} ${tk.text.slice(0, 120)}`);

        // 他人の名前では登録できない
        const tk2 = await api("/rest/v1/talks", {
          token: pToken, method: "POST",
          body: { event_id: eventId, user_id: adminId, title: `${PREFIX}fake` },
        });
        check("G cannot create talk for others", tk2.status === 401 || tk2.status === 403,
          `status=${tk2.status}`);
        if (tk2.status === 201) {
          await api(`/rest/v1/talks?user_id=eq.${adminId}&title=eq.${PREFIX}fake`, { token, method: "DELETE" });
        }

        // 参加表明の登録→取消
        const at = await api("/rest/v1/attendances", {
          token: pToken, method: "POST", body: { event_id: eventId, user_id: pId },
        });
        check("G create own attendance", at.status === 201, `status=${at.status}`);
        const atDel = await api(`/rest/v1/attendances?event_id=eq.${eventId}&user_id=eq.${pId}`, {
          token: pToken, method: "DELETE",
        });
        check("G delete own attendance", atDel.status === 200, `status=${atDel.status}`);

        // Storage：自分のフォルダは可、他人のフォルダは不可
        const upOwn = await storage(`${pId}/${eventId}/${PREFIX}slide.txt`, { token: pToken });
        check("G storage upload own folder", upOwn.status === 200, `status=${upOwn.status}`);
        const upOther = await storage(`${adminId}/${eventId}/${PREFIX}slide.txt`, { token: pToken });
        check("G storage upload others folder denied", upOther.status !== 200, `status=${upOther.status}`);
        await storage(`${pId}/${eventId}/${PREFIX}slide.txt`, { token: pToken, method: "DELETE" }).catch(() => {});
        if (upOther.status === 200) {
          await storage(`${adminId}/${eventId}/${PREFIX}slide.txt`, { token, method: "DELETE" }).catch(() => {});
        }

        // join 参照（参加者ページの読み方）
        const j = await api(
          `/rest/v1/talks?select=title,profiles(display_name),events(title)&event_id=eq.${eventId}`,
          { token: pToken });
        check("G join read talks",
          j.status === 200 && j.json?.[0]?.profiles?.display_name === `${PREFIX}participant` &&
          j.json?.[0]?.events?.title === `${PREFIX}event-edited`,
          `status=${j.status} ${JSON.stringify(j.json).slice(0, 160)}`);
      }

      // ---------- E: 管理者 Storage ----------
      const up = await storage(`${adminId}/${eventId}/${PREFIX}slide.txt`, { token });
      check("E admin storage upload", up.status === 200, `status=${up.status}`);
      const del = await storage(`${adminId}/${eventId}/${PREFIX}slide.txt`, { token, method: "DELETE" });
      const delJson = await del.json().catch(() => null);
      // 200 でも空配列なら実体は消えていない（SELECTポリシー欠落時に発生）
      check("E admin storage delete",
        del.status === 200 && Array.isArray(delJson) && delJson.length === 1,
        `status=${del.status} body=${JSON.stringify(delJson).slice(0, 120)}`);

      // 開催回削除 → 発表・参加記録が cascade で消えること
      const de = await api(`/rest/v1/events?id=eq.${eventId}`, { token, method: "DELETE" });
      check("E delete event", de.status === 200, `status=${de.status}`);
      const left = await api(`/rest/v1/talks?select=id&event_id=eq.${eventId}`, { token });
      check("E cascade talks removed", left.status === 200 && left.json?.length === 0,
        `remaining=${JSON.stringify(left.json)}`);
      eventId = null;
    } finally {
      if (eventId) await api(`/rest/v1/events?id=eq.${eventId}`, { token, method: "DELETE" });
      // 参加者プロフィールを削除（発表・参加記録も cascade で消える）
      if (pToken && pId) {
        await api(`/rest/v1/profiles?id=eq.${pId}`, { token: pToken, method: "DELETE" });
      }
    }
  }
}

console.log(failures === 0 ? "\nALL INTEGRATION TESTS PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
