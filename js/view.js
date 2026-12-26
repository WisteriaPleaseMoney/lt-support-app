// ============================================================
// LT会サポート 参加者用ページ
// 未ログイン：発表内容とランキングの閲覧のみ。
// ログイン中：参加表明、自分の発表の登録・編集・削除、
// プロフィール設定（表示名・Discord ID・アイコン）ができる。
// 参加者のログインは「ログインID＋パスワード」方式。
// IDは内部用の疑似メールアドレスに変換して Supabase Auth に渡し、
// 外部に公開されることはない。管理者は admin.html から従来どおり
// メールアドレスでログインする（このページのIDログインとは別系統）。
// ============================================================

const cfg = window.LT_CONFIG || {};
const isConfigured =
  cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("xxxxxxxxxxxx") &&
  cfg.SUPABASE_ANON_KEY && cfg.SUPABASE_ANON_KEY !== "YOUR_SUPABASE_ANON_KEY";

let db = null;
if (isConfigured && window.supabase) {
  db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { experimental: { passkey: true } } // パスキー（ベータ機能）のオプトイン
  });
} else {
  document.getElementById("setup-warning").classList.remove("hidden");
}

const SLIDES_BUCKET = "slides";
const AVATARS_BUCKET = "avatars";
const LOGIN_ID_DOMAIN = "id.ltsupport.local";
const LOGIN_ID_RE = /^[a-z0-9_-]{3,20}$/;

let session = null;
let myProfile = null;
let eventsCache = [];
let talksCache = [];
let profilesCache = [];
let attendancesCache = [];

// ---------- ユーティリティ ----------
// 開催日時の表示整形："2026-12-28T19:00:00" → "2026/12/28 19:00"（00:00 のときは日付だけ）
function fmtEventDate(v) {
  if (!v) return "";
  const [d, t] = String(v).split("T");
  const parts = d.split("-");
  if (parts.length !== 3) return String(v);
  const base = parts[0] + "/" + parts[1] + "/" + parts[2];
  if (!t) return base;
  const hm = t.slice(0, 5);
  return hm === "00:00" ? base : base + " " + hm;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function idToEmail(loginId) {
  return `${loginId.trim().toLowerCase()}@${LOGIN_ID_DOMAIN}`;
}

function fileUrl(filePath) {
  if (!filePath) return null;
  return db.storage.from(SLIDES_BUCKET).getPublicUrl(filePath).data.publicUrl;
}

// ---------- アップロード検証（セキュリティ対策） ----------
// バケット側の制限（migration-security-20261209.sql）と対応させること。
const SLIDE_MAX_BYTES = 40 * 1024 * 1024; // スライドは40MBまで
const SLIDE_EXTS = ["pdf", "pptx", "key", "png", "jpg", "jpeg", "gif", "webp", "md", "txt", "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "mpg", "mpeg", "3gp"];
const ICON_MAX_BYTES = 5 * 1024 * 1024; // アイコンは5MBまで
const ICON_EXTS = ["png", "jpg", "jpeg", "gif", "webp"];

// Supabase Storage のキーは日本語等の非ASCII文字を受け付けないため、
// 保存パス用にASCII化する（表示名 file_name は元の名前のまま保持）。
function safeStorageName(name) {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const safeBase = base.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "file";
  return ext ? `${safeBase}.${ext}` : safeBase;
}
function validateSlideFile(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!SLIDE_EXTS.includes(ext)) {
    return `対応していないファイル形式です（.${ext}）。PDF・PowerPoint・Keynote・画像・動画・テキストのみアップロードできます。`;
  }
  if (file.size > SLIDE_MAX_BYTES) return "ファイルサイズが上限（40MB）を超えています。";
  return null;
}

function validateIconFile(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!ICON_EXTS.includes(ext) || !file.type.startsWith("image/")) {
    return "アイコンは画像ファイル（png・jpg・gif・webp）にしてください。";
  }
  if (file.size > ICON_MAX_BYTES) return "アイコンのサイズが上限（5MB）を超えています。";
  return null;
}

// サーバー側のパスワード要件（Supabase Auth の設定）と揃えたチェック。
// 要件：10文字以上＋英小文字・英大文字・数字をそれぞれ1文字以上。
const PASSWORD_RULE_MESSAGE = "パスワードは10文字以上で、英大文字・英小文字・数字をそれぞれ1文字以上含めてください。";
function validatePassword(pw) {
  if (pw.length < 10) return PASSWORD_RULE_MESSAGE;
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw)) return PASSWORD_RULE_MESSAGE;
  return null;
}

function iconUrl(iconPath) {
  if (!iconPath) return null;
  return db.storage.from(AVATARS_BUCKET).getPublicUrl(iconPath).data.publicUrl;
}

function avatarHtml(profile, name) {
  if (profile?.icon_path) {
    return `<img class="avatar" src="${esc(iconUrl(profile.icon_path))}" alt="">`;
  }
  return `<span class="avatar-initial">${esc((name || "?").slice(0, 1))}</span>`;
}

function profileOf(userId) {
  return profilesCache.find((p) => p.id === userId) || null;
}

function myTalkIn(eventId) {
  if (!session) return null;
  return talksCache.find((t) => t.event_id === eventId && t.user_id === session.user.id) || null;
}

function iAttend(eventId) {
  if (!session) return false;
  return attendancesCache.some((a) => a.event_id === eventId && a.user_id === session.user.id);
}

// ---------- データ読み込み ----------
async function loadAll() {
  if (!db) return;
  const box = document.getElementById("view-events");
  try {
    const [ev, tk, pf, at] = await Promise.all([
      db.from("events").select("*").order("event_date", { ascending: false }),
      db.from("talks").select("*, profiles(display_name, icon_path)").order("created_at"),
      db.from("profiles").select("*").order("display_name"),
      db.from("attendances").select("*")
    ]);
    if (ev.error) throw ev.error;
    if (tk.error) throw tk.error;
    if (pf.error) throw pf.error;
    if (at.error) throw at.error;
    eventsCache = ev.data;
    talksCache = tk.data;
    profilesCache = pf.data;
    attendancesCache = at.data;
    renderEvents();
    renderRanking();
    fillUserSuggest();
    applySearch();
  } catch (e) {
    box.innerHTML = `<p>読み込みに失敗しました: ${esc(e.message)}</p>`;
  }
}

// ---------- 開催回と発表の描画 ----------
function talkRowHtml(t) {
  const p = t.profiles || profileOf(t.user_id);
  const name = p?.display_name || "?";
  const link = t.file_path
    ? ` <a class="file-link slide-link" href="${esc(fileUrl(t.file_path))}" target="_blank" rel="noopener"><span class="material-symbols-rounded">attach_file</span> ${esc(t.file_name || "スライド")}</a>`
    : "";
  const own = session && t.user_id === session.user.id;
  const actions = own
    ? `<span class="talk-actions"><button type="button" class="link-btn" data-action="edit-talk" data-talk="${t.id}"><span class="material-symbols-rounded">edit</span>編集</button>` +
      `<button type="button" class="link-btn" data-action="delete-talk" data-talk="${t.id}"><span class="material-symbols-rounded">delete</span>削除</button></span>`
    : "";
  return `<li data-talk-id="${t.id}"><span><strong>${esc(t.title)}</strong>${link} <span class="muted talk-presenter">${avatarHtml(p, name)}${esc(name)}</span></span>${actions}</li>`;
}

const LIVE_WINDOW_MS = 3 * 60 * 60 * 1000; // 開始から3時間以内は「開催中」とみなす

function eventBadge(ev, now, isNearest) {
  const start = new Date(ev.event_date).getTime();
  if (start <= now && now <= start + LIVE_WINDOW_MS) {
    return `<span class="event-badge live"><span class="material-symbols-rounded">sensors</span>開催中</span>`;
  }
  if (start > now) {
    const d = new Date(ev.event_date);
    const n = new Date(now);
    const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    if (sameDay) return `<span class="event-badge"><span class="material-symbols-rounded">event</span>本日開催</span>`;
    if (isNearest) return `<span class="event-badge"><span class="material-symbols-rounded">event_upcoming</span>次回開催</span>`;
  }
  return "";
}

function buildEventSection(ev, badgeHtml, cls, isPast = false) {
    const section = document.createElement("section");
    if (cls) section.className = cls;
    const evTalks = talksCache.filter((t) => t.event_id === ev.id);
    const items = evTalks.length === 0
      ? "<li class='muted'>発表はまだ登録されていません</li>"
      : evTalks.map(talkRowHtml).join("");

    let actionHtml = "";
    if (isPast) {
      // 過去のLTでは参加表明・発表登録は締め切る。自分の発表の編集・削除は各行から引き続き可能。
      // 参加していた場合は、その記録として「参加済み」だけを静的に表示する。
      if (session && myProfile && (iAttend(ev.id) || myTalkIn(ev.id))) {
        actionHtml = `<div class="event-actions"><span class="attend-btn active attend-static"><span class="material-symbols-rounded">check_circle</span>参加済み</span></div>`;
      }
    } else if (session && myProfile) {
      const mine = myTalkIn(ev.id);
      let attendBtn;
      if (mine) {
        attendBtn = `<button type="button" class="attend-btn" disabled><span class="material-symbols-rounded">check_circle</span>発表登録済み（参加としてカウント）</button>`;
      } else if (iAttend(ev.id)) {
        attendBtn = `<button type="button" class="attend-btn active" data-action="unattend" data-event="${ev.id}"><span class="material-symbols-rounded">check_circle</span>参加済み（クリックで取り消し）</button>`;
      } else {
        attendBtn = `<button type="button" class="attend-btn" data-action="attend" data-event="${ev.id}"><span class="material-symbols-rounded">how_to_reg</span>参加する</button>`;
      }
      actionHtml =
        `<div class="event-actions">${attendBtn}` +
        `<button type="button" class="link-btn" data-action="toggle-talk-form" data-event="${ev.id}"><span class="material-symbols-rounded">present_to_all</span>発表内容を登録</button></div>` +
        `<form class="talk-create-form hidden" data-talk-form="${ev.id}">` +
        `<label>タイトル（必須） <input type="text" name="title" required></label>` +
        `<label>スライドファイル（任意） <input type="file" name="file" accept=".pdf,.pptx,.key,.png,.jpg,.jpeg,.gif,.webp,.md,.txt,.heic,.heif,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.mpg,.mpeg,.3gp,video/*"></label>` +
        `<p class="muted">ファイルは任意です。公開したくない場合はタイトルだけ登録できます。<br>対応形式：pdf／pptx／key／png／jpg／gif／webp／md／txt／mp4／mov／webm等の動画（40MBまで）<br>HEIC／HEIFの写真は、アップロード時にJPEGへ自動変換されます。</p>` +
        `<button type="submit"><span class="material-symbols-rounded">add</span>登録する</button>` +
        `</form>`;
    } else if (session && !myProfile) {
      actionHtml = `<p class="muted">参加表明や発表登録にはプロフィール設定（表示名）が必要です。上の「プロフィール設定」から登録してください。</p>`;
    }

    section.innerHTML =
      (badgeHtml ? `<p class="event-badge-row">${badgeHtml}</p>` : "") +
      `<h3>${esc(ev.title)} <span class="muted">${esc(fmtEventDate(ev.event_date))}</span></h3>` +
      (ev.theme ? `<p class="muted">${esc(ev.theme)}</p>` : "") +
      (ev.body ? `<p class="muted pre-wrap">${esc(ev.body)}</p>` : "") +
      `<ul class="list">${items}</ul>` +
      actionHtml;
    return section;
}

function renderEvents() {
  const upBox = document.getElementById("view-upcoming");
  const pastBox = document.getElementById("view-events");
  if (!upBox || !pastBox) return;
  const now = Date.now();
  const upcoming = [];
  const past = [];
  for (const ev of eventsCache) {
    const start = new Date(ev.event_date).getTime();
    if (now <= start + LIVE_WINDOW_MS) upcoming.push(ev);
    else past.push(ev);
  }
  upcoming.sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
  // past は eventsCache の並び（開催日時の新しい順）を維持する
  upBox.innerHTML = "";
  if (upcoming.length === 0) {
    upBox.innerHTML = "<p class='muted'>開催予定のLTがありません</p>";
  } else {
    upcoming.forEach((ev, i) => {
      const live = new Date(ev.event_date).getTime() <= now;
      upBox.appendChild(buildEventSection(ev, eventBadge(ev, now, i === 0), live ? "event-live" : i === 0 ? "event-next" : ""));
    });
  }
  pastBox.innerHTML = "";
  if (past.length === 0) {
    pastBox.innerHTML = "<p class='muted'>過去のLTはまだありません</p>";
  } else {
    for (const ev of past) pastBox.appendChild(buildEventSection(ev, "", "", true));
  }
}

// ---------- ランキング ----------
function crownHtml(rank, count) {
  if (count <= 0 || rank > 2) return "";
  return `<span class="material-symbols-rounded crown crown-${rank + 1}">crown</span>`;
}

function renderRanking() {
  const attCount = {}, talkCount = {};
  attendancesCache.forEach((a) => attCount[a.user_id] = (attCount[a.user_id] || 0) + 1);
  talksCache.forEach((t) => talkCount[t.user_id] = (talkCount[t.user_id] || 0) + 1);
  const base = profilesCache
    .filter((p) => p.show_in_ranking !== false) // ランキング表示オフの人は除外（未設定は表示）
    .map((p) => ({ ...p, att: attCount[p.id] || 0, talk: talkCount[p.id] || 0 }));
  const nameCell = (m, rank, count) =>
    `<td><span class="rank-badge">${count > 0 && rank <= 2 ? crownHtml(rank, count) : '<span class="crown-spacer"></span>'}<span class="rank-num">${rank + 1}</span></span>${avatarHtml(m, m.display_name)}${esc(m.display_name)}${m.discord_id ? `<span class="discord-id">Discord: ${esc(m.discord_id)}</span>` : ""}</td>`;
  const byName = (a, b) => a.display_name.localeCompare(b.display_name);
  // 0回の人は各ランキングに表示しない
  const attRows = base.filter((m) => m.att > 0)
    .sort((a, b) => b.att - a.att || b.talk - a.talk || byName(a, b));
  const talkRows = base.filter((m) => m.talk > 0)
    .sort((a, b) => b.talk - a.talk || b.att - a.att || byName(a, b));
  const attBody = document.querySelector("#view-attend-table tbody");
  if (attBody) attBody.innerHTML = attRows.length === 0
    ? "<tr><td colspan='2' class='muted'>まだ参加の記録がありません</td></tr>"
    : attRows.map((m, i) => `<tr>${nameCell(m, i, m.att)}<td>${m.att}</td></tr>`).join("");
  const talkBody = document.querySelector("#view-talk-table tbody");
  if (talkBody) talkBody.innerHTML = talkRows.length === 0
    ? "<tr><td colspan='2' class='muted'>まだ発表の記録がありません</td></tr>"
    : talkRows.map((m, i) => `<tr>${nameCell(m, i, m.talk)}<td>${m.talk}</td></tr>`).join("");
  // 自分の記録（ログイン中のみ表示）
  const myRec = document.getElementById("view-my-record");
  if (myRec) {
    if (session) {
      const uid = session.user.id;
      myRec.innerHTML = `<span class="material-symbols-rounded">person</span>あなたの記録：参加 <strong>${attCount[uid] || 0}</strong> 回 ／ 発表 <strong>${talkCount[uid] || 0}</strong> 回`;
      myRec.classList.remove("hidden");
    } else {
      myRec.classList.add("hidden");
    }
  }
}

// ランキング内の参加／発表タブ切り替え
document.querySelectorAll("[data-rank-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-rank-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    const isAttend = btn.dataset.rankTab === "attend";
    document.getElementById("view-attend-table").classList.toggle("hidden", !isAttend);
    document.getElementById("view-talk-table").classList.toggle("hidden", isAttend);
  });
});

// ---------- 検索 ----------
function fillUserSuggest() {
  const dl = document.getElementById("view-user-suggest");
  if (!dl) return;
  dl.innerHTML = profilesCache
    .map((p) => `<option value="${esc(p.display_name)}"></option>`)
    .join("");
}

function applySearch() {
  const q = document.getElementById("view-search").value.trim().toLowerCase();
  document.querySelectorAll("#vtab-events li[data-talk-id]").forEach((li) => {
    const t = talksCache.find((x) => x.id === li.dataset.talkId);
    const hit = !q || !t ||
      t.title.toLowerCase().includes(q) ||
      (t.profiles?.display_name || "").toLowerCase().includes(q);
    li.style.display = hit ? "" : "none";
  });
}

document.getElementById("view-search").addEventListener("input", applySearch);

// ---------- タブ切り替え ----------
// パネルの一覧はタブボタン（data-vtab）から導出する。ハードコードした
// 一覧と HTML 側のタブがずれる（タブ追加時に直し忘れる）と、選択中の
// タブのパネルが hidden のまま残って本文が真っ白になるため。
const vtabBtns = document.querySelectorAll("[data-vtab]");
vtabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    vtabBtns.forEach((b) => b.classList.toggle("active", b === btn));
    vtabBtns.forEach((b) => {
      const panel = document.getElementById("vtab-" + b.dataset.vtab);
      if (panel) panel.classList.toggle("hidden", b !== btn);
    });
  });
});

// ---------- 参加・発表まわりの操作（イベント委譲） ----------
document.getElementById("vtab-events").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || !db || !session) return;
  const action = btn.dataset.action;

  if (action === "attend" || action === "unattend") {
    const eventId = btn.dataset.event;
    btn.disabled = true;
    if (action === "attend") {
      // 既に参加登録済みの場合はそのまま成功扱いにする（別タブ操作などで
      // 表示と実データがずれたときに duplicate key エラーにしない）
      const { error } = await db.from("attendances")
        .upsert({ event_id: eventId, user_id: session.user.id });
      if (error) { alert("参加登録に失敗しました: " + error.message); btn.disabled = false; return; }
    } else {
      const { error } = await db.from("attendances")
        .delete().eq("event_id", eventId).eq("user_id", session.user.id);
      if (error) { alert("取り消しに失敗しました: " + error.message); btn.disabled = false; return; }
    }
    await loadAll();
  }

  if (action === "toggle-talk-form") {
    const form = document.querySelector(`[data-talk-form="${btn.dataset.event}"]`);
    if (form) {
      const open = !form.classList.toggle("hidden");
      btn.classList.toggle("active", open);
      btn.setAttribute("aria-expanded", String(open));
    }
  }

  if (action === "delete-talk") {
    const t = talksCache.find((x) => x.id === btn.dataset.talk);
    if (!t) return;
    // 同じ開催回に自分の発表が他に残っていない場合は、参加登録もまとめて解除する
    const stillHasTalk = talksCache.some(
      (x) => x.event_id === t.event_id && x.user_id === t.user_id && x.id !== t.id
    );
    const msg = stillHasTalk
      ? "この発表を削除しますか？"
      : "この発表を削除しますか？\n参加登録もあわせて解除されます。";
    if (!confirm(msg)) return;
    if (t.file_path) await db.storage.from(SLIDES_BUCKET).remove([t.file_path]);
    const { error } = await db.from("talks").delete().eq("id", t.id);
    if (error) return alert("削除に失敗しました: " + error.message);
    if (!stillHasTalk) {
      await db.from("attendances").delete().eq("event_id", t.event_id).eq("user_id", t.user_id);
    }
    await loadAll();
  }

  if (action === "edit-talk") {
    const t = talksCache.find((x) => x.id === btn.dataset.talk);
    if (!t) return;
    // 編集中は、その開催回の参加・発表登録ボタンを隠して画面をすっきりさせる
    const section = btn.closest("section");
    if (section) {
      section.querySelector(".event-actions")?.classList.add("hidden");
      section.querySelector(".talk-create-form")?.classList.add("hidden");
      const toggleBtn = section.querySelector('[data-action="toggle-talk-form"]');
      if (toggleBtn) {
        toggleBtn.classList.remove("active");
        toggleBtn.setAttribute("aria-expanded", "false");
      }
    }
    const li = btn.closest("li");
    li.innerHTML =
      `<form class="talk-edit-form" data-edit-form="${t.id}">` +
      `<label>タイトル（必須） <input type="text" name="title" value="${esc(t.title)}" required></label>` +
      (t.file_path
        ? `<p class="muted">現在のファイル：${esc(t.file_name || "スライド")}</p>` +
          `<label>差し替える場合だけ選択 <input type="file" name="file" accept=".pdf,.pptx,.key,.png,.jpg,.jpeg,.gif,.webp,.md,.txt,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.mpg,.mpeg,.3gp,video/*"></label>` +
          `<label class="inline-check"><input type="checkbox" name="remove-file"> ファイルを削除する（タイトルだけ残す）</label>`
        : `<label>スライドファイル（任意） <input type="file" name="file" accept=".pdf,.pptx,.key,.png,.jpg,.jpeg,.gif,.webp,.md,.txt,.heic,.heif,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.mpg,.mpeg,.3gp,video/*"></label><p class="muted">対応形式：pdf／pptx／key／png／jpg／gif／webp／md／txt／mp4／mov／webm等の動画（40MBまで）<br>HEIC／HEIFの写真は、アップロード時にJPEGへ自動変換されます。</p>`) +
      `<button type="submit"><span class="material-symbols-rounded">check</span>保存する</button> ` +
      `<button type="button" class="link-btn" data-action="cancel-edit">キャンセル</button>` +
      `</form>`;
  }

  if (action === "cancel-edit") {
    renderEvents();
    applySearch();
  }
});

document.getElementById("vtab-events").addEventListener("submit", async (e) => {
  const createForm = e.target.closest("[data-talk-form]");
  const editForm = e.target.closest("[data-edit-form]");
  if (!createForm && !editForm) return;
  e.preventDefault();
  if (!db || !session) return;
  const uid = session.user.id;

  if (createForm) {
    const eventId = createForm.dataset.talkForm;
    const title = createForm.elements.title.value.trim();
    let file = createForm.elements.file.files[0] || null;
    let filePath = null, fileName = null;
    if (file) {
      try { file = await convertHeicIfNeeded(file); } catch (e) { return alert(e.message); }
      const vErr = validateSlideFile(file);
      if (vErr) return alert(vErr);
      fileName = file.name;
      filePath = `${uid}/${eventId}/${Date.now()}_${safeStorageName(file.name)}`;
      const { error: upErr } = await db.storage.from(SLIDES_BUCKET).upload(filePath, file);
      if (upErr) return alert("ファイルのアップロードに失敗しました: " + upErr.message);
    }
    const { error } = await db.from("talks").insert({
      event_id: eventId, user_id: uid, title, file_path: filePath, file_name: fileName
    });
    if (error) {
      if (filePath) await db.storage.from(SLIDES_BUCKET).remove([filePath]);
      return alert("発表の登録に失敗しました: " + error.message);
    }
    // 発表者は自動で参加者にも含める
    await db.from("attendances").upsert({ event_id: eventId, user_id: uid });
    await loadAll();
  }

  if (editForm) {
    const t = talksCache.find((x) => x.id === editForm.dataset.editForm);
    if (!t) return;
    const title = editForm.elements.title.value.trim();
    let file = editForm.elements.file?.files[0] || null;
    const removeFile = editForm.elements["remove-file"]?.checked || false;
    const updates = { title };
    let oldPath = null;
    if (file) {
      try { file = await convertHeicIfNeeded(file); } catch (e) { return alert(e.message); }
      const vErr = validateSlideFile(file);
      if (vErr) return alert(vErr);
      const newPath = `${uid}/${t.event_id}/${Date.now()}_${safeStorageName(file.name)}`;
      const { error: upErr } = await db.storage.from(SLIDES_BUCKET).upload(newPath, file);
      if (upErr) return alert("ファイルのアップロードに失敗しました: " + upErr.message);
      updates.file_path = newPath;
      updates.file_name = file.name;
      oldPath = t.file_path;
    } else if (removeFile && t.file_path) {
      updates.file_path = null;
      updates.file_name = null;
      oldPath = t.file_path;
    }
    const { error } = await db.from("talks").update(updates).eq("id", t.id);
    if (error) return alert("保存に失敗しました: " + error.message);
    if (oldPath) await db.storage.from(SLIDES_BUCKET).remove([oldPath]);
    await loadAll();
  }
});

// ---------- 認証UI ----------
function refreshAuthUI() {
  const loggedIn = !!session;
  document.getElementById("viewer-auth-actions").classList.toggle("hidden", loggedIn);
  document.getElementById("viewer-auth-bar").classList.toggle("hidden", !loggedIn);
  if (loggedIn) {
    refreshPasskeyRegisterBtn(document.getElementById("viewer-passkey-btn"), session.user.id);
    const chip = document.getElementById("viewer-user-chip");
    if (myProfile) {
      chip.innerHTML = `${avatarHtml(myProfile, myProfile.display_name)}<strong>${esc(myProfile.display_name)}</strong>`;
    } else {
      chip.innerHTML = `<span class="muted">プロフィール未設定</span>`;
    }
  }
}

function openAuthPanel(mode) {
  document.getElementById("auth-panel").classList.remove("hidden");
  document.getElementById("login-block").classList.toggle("hidden", mode === "signup");
  document.getElementById("signup-block").classList.toggle("hidden", mode !== "signup");
  document.getElementById("profile-panel").classList.add("hidden");
}

document.getElementById("open-login-btn").addEventListener("click", () => openAuthPanel("login"));
document.getElementById("open-signup-btn").addEventListener("click", () => openAuthPanel("signup"));
document.getElementById("show-signup-btn").addEventListener("click", () => openAuthPanel("signup"));
document.getElementById("show-login-btn").addEventListener("click", () => openAuthPanel("login"));
document.getElementById("auth-panel-close").addEventListener("click", () => {
  document.getElementById("auth-panel").classList.add("hidden");
});

document.getElementById("v-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const loginId = document.getElementById("v-login-id").value.trim().toLowerCase();
  const password = document.getElementById("v-login-password").value;
  const errBox = document.getElementById("v-login-error");
  errBox.textContent = "";
  if (!LOGIN_ID_RE.test(loginId)) {
    errBox.textContent = "ログインIDの形式が正しくありません（半角英数字・_・-、3〜20文字）。";
    return;
  }
  const { error } = await db.auth.signInWithPassword({ email: idToEmail(loginId), password });
  if (error) {
    errBox.textContent = "ログインに失敗しました。ログインIDとパスワードを確認してください。";
  }
  // 成功時は onAuthStateChange 側で画面が切り替わる
});

document.getElementById("v-signup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const loginId = document.getElementById("v-signup-id").value.trim().toLowerCase();
  const password = document.getElementById("v-signup-password").value;
  const displayName = document.getElementById("v-signup-name").value.trim();
  const errBox = document.getElementById("v-signup-error");
  errBox.textContent = "";
  if (!LOGIN_ID_RE.test(loginId)) {
    errBox.textContent = "ログインIDは半角英数字・_・-で3〜20文字にしてください。";
    return;
  }
  const pwErr = validatePassword(password);
  if (pwErr) {
    errBox.textContent = pwErr;
    return;
  }
  if (!displayName) {
    errBox.textContent = "表示名を入力してください。";
    return;
  }
  const { data, error } = await db.auth.signUp({ email: idToEmail(loginId), password });
  if (error) {
    errBox.textContent = /already|registered/i.test(error.message)
      ? "このログインIDは既に使われています。"
      : "登録に失敗しました: " + error.message;
    return;
  }
  if (!data.session) {
    errBox.textContent = "登録は受け付けましたが、ログイン状態になりませんでした。管理者にお問い合わせください。";
    return;
  }
  const { error: pErr } = await db.from("profiles").upsert({
    id: data.session.user.id, display_name: displayName
  });
  if (pErr) {
    errBox.textContent = "プロフィールの作成に失敗しました: " + pErr.message;
    return;
  }
  // 認証イベント側の取得が作成より先に走ると「プロフィール未設定」のままになるため、ここで即時反映する
  session = data.session;
  myProfile = { id: data.session.user.id, display_name: displayName, discord_id: null, icon_path: null, is_admin: false };
  refreshAuthUI();
  alert("登録が完了しました。次回からパスワードなしで入れるよう、ヘッダーの「パスキーを登録」からの登録がおすすめです。");
  // 以降は onAuthStateChange 側で画面が切り替わる
});

if (!window.PublicKeyCredential || !db?.auth?.signInWithPasskey) {
  document.getElementById("v-passkey-login-btn")?.classList.add("hidden");
  document.getElementById("viewer-passkey-btn")?.classList.add("hidden");
}

document.getElementById("v-passkey-login-btn").addEventListener("click", async () => {
  if (!db) return;
  const errBox = document.getElementById("v-passkey-error");
  errBox.textContent = "";
  try {
    const { error } = await db.auth.signInWithPasskey();
    if (error) errBox.textContent = "パスキーでのログインに失敗しました。認証ダイアログを最後まで完了して、もう一度お試しください。";
  } catch {
    errBox.textContent = "パスキーでのログインに失敗しました。";
  }
});


// ---------- パスキーの登録済み判定 ----------
// ブラウザからは端末内のパスキーを直接列挙できない仕様のため、登録成功時に
// このブラウザの localStorage へパスキーIDを記録し、サーバー側の一覧と照合して判定する。
function passkeyMarks() {
  try { return JSON.parse(localStorage.getItem("lt-passkey-id") || "{}"); } catch { return {}; }
}
function savePasskeyMark(userId, passkeyId) {
  const marks = passkeyMarks();
  marks[userId] = passkeyId;
  try { localStorage.setItem("lt-passkey-id", JSON.stringify(marks)); } catch {}
}
function clearPasskeyMark(userId) {
  const marks = passkeyMarks();
  delete marks[userId];
  try { localStorage.setItem("lt-passkey-id", JSON.stringify(marks)); } catch {}
}
async function recordPasskeyMark(userId, data) {
  let passkeyId = data?.id || null;
  if (!passkeyId && db?.auth?.passkey?.list) {
    try {
      const { data: list } = await db.auth.passkey.list();
      if (Array.isArray(list) && list.length) {
        passkeyId = list.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0].id;
      }
    } catch {}
  }
  if (userId && passkeyId) savePasskeyMark(userId, passkeyId);
}
async function refreshPasskeyRegisterBtn(btn, userId) {
  if (!btn || !userId || !db?.auth?.passkey?.list) return;
  const mark = passkeyMarks()[userId];
  if (!mark) return;
  try {
    const { data, error } = await db.auth.passkey.list();
    if (error || !Array.isArray(data)) return;
    if (data.some((p) => p.id === mark)) {
      btn.disabled = true;
      btn.innerHTML = '<span class="material-symbols-rounded">passkey</span>パスキー登録済み';
    } else {
      clearPasskeyMark(userId); // サーバー側で削除されていたら、再登録できるよう記録を消す
    }
  } catch { /* 一覧が取れない場合は現状のまま */ }
}

async function registerPasskey() {
  if (!db) return;
  try {
    const { data, error } = await db.auth.registerPasskey();
    if (error) {
      // このデバイスに登録済みの場合はOSが重複を弾く。その場合は登録済みとして扱う
      if (/previously registered|InvalidState|already/i.test(error.message || "") || error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
        await recordPasskeyMark(session?.user?.id, null);
        refreshPasskeyRegisterBtn(document.getElementById("viewer-passkey-btn"), session?.user?.id);
        return alert("このデバイスにはすでにパスキーが登録されています。");
      }
      return alert("パスキーの登録に失敗しました。認証ダイアログを最後まで完了して、もう一度お試しください。");
    }
    await recordPasskeyMark(session?.user?.id, data);
    refreshPasskeyRegisterBtn(document.getElementById("viewer-passkey-btn"), session?.user?.id);
    alert("パスキーを登録しました。次回からパスキーでログインできます。");
  } catch {
    alert("パスキーの登録に失敗しました。");
  }
}

document.getElementById("viewer-passkey-btn").addEventListener("click", registerPasskey);

document.getElementById("viewer-logout-btn").addEventListener("click", async () => {
  if (!db) return;
  await db.auth.signOut();
});

// ---------- プロフィール設定 ----------
document.getElementById("viewer-profile-btn").addEventListener("click", () => {
  if (!session) return;
  document.getElementById("v-profile-name").value = myProfile?.display_name || "";
  document.getElementById("v-profile-discord").value = myProfile?.discord_id || "";
  document.getElementById("v-profile-icon-preview").innerHTML = myProfile?.icon_path
    ? `${avatarHtml(myProfile, myProfile.display_name)} 現在のアイコン`
    : "";
  document.getElementById("v-profile-ranking").checked = myProfile?.show_in_ranking !== false;
  document.getElementById("v-profile-saved").classList.add("hidden");
  document.getElementById("v-profile-error").textContent = "";
  document.getElementById("auth-panel").classList.add("hidden");
  document.getElementById("profile-panel").classList.remove("hidden");
});

document.getElementById("profile-panel-close").addEventListener("click", () => {
  document.getElementById("profile-panel").classList.add("hidden");
});

document.getElementById("v-profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db || !session) return;
  const errBox = document.getElementById("v-profile-error");
  errBox.textContent = "";
  const displayName = document.getElementById("v-profile-name").value.trim();
  const discordId = document.getElementById("v-profile-discord").value.trim() || null;
  let iconFile = document.getElementById("v-profile-icon").files[0] || null;
  if (!displayName) { errBox.textContent = "表示名を入力してください。"; return; }
  if (iconFile) {
    try { iconFile = await convertHeicIfNeeded(iconFile, 1024); }
    catch (e) { errBox.textContent = e.message; return; }
  }

  let iconPath = myProfile?.icon_path || null;
  let oldIconPath = null;
  if (iconFile) {
    const iErr = validateIconFile(iconFile);
    if (iErr) { errBox.textContent = iErr; return; }
    const ext = (iconFile.name.split(".").pop() || "png").toLowerCase();
    const newPath = `${session.user.id}/icon_${Date.now()}.${ext}`;
    const { error: upErr } = await db.storage.from(AVATARS_BUCKET).upload(newPath, iconFile);
    if (upErr) { errBox.textContent = "アイコンのアップロードに失敗しました: " + upErr.message; return; }
    oldIconPath = iconPath;
    iconPath = newPath;
  }

  const row = { id: session.user.id, display_name: displayName, discord_id: discordId, icon_path: iconPath, show_in_ranking: document.getElementById("v-profile-ranking").checked };
  // 既存行の有無を手元のキャッシュで判断すると、新規登録直後の競合で重複キーエラーになるため upsert にする
  let { error } = await db.from("profiles").upsert(row);
  let rankingPending = false;
  if (error && /show_in_ranking/.test(error.message || "")) {
    // 移行用SQL（migration-ranking-visibility.sql）未実行の間は、ランキング設定なしで保存する
    const { show_in_ranking: _drop, ...rest } = row;
    ({ error } = await db.from("profiles").upsert(rest));
    rankingPending = !error;
  }
  if (error) { errBox.textContent = "保存に失敗しました: " + error.message; return; }
  if (rankingPending) errBox.textContent = "保存しました。ランキング表示の設定は、移行用SQLの実行後に反映されます。";
  if (oldIconPath) await db.storage.from(AVATARS_BUCKET).remove([oldIconPath]);

  myProfile = { ...(myProfile || {}), ...row };
  document.getElementById("v-profile-saved").classList.remove("hidden");
  refreshAuthUI();
  await loadAll();
});

document.getElementById("v-delete-account-btn").addEventListener("click", async () => {
  if (!db || !session) return;
  if (!confirm("退会しますか？\nプロフィールと、登録した発表・参加記録がすべて削除されます。")) return;
  const uid = session.user.id;
  // 発表に紐づくファイルを先に消す（プロフィール削除で発表レコードは cascade 削除される）
  const myTalks = talksCache.filter((t) => t.user_id === uid);
  const paths = myTalks.map((t) => t.file_path).filter(Boolean);
  if (paths.length > 0) await db.storage.from(SLIDES_BUCKET).remove(paths);
  if (myProfile?.icon_path) await db.storage.from(AVATARS_BUCKET).remove([myProfile.icon_path]);
  const { error } = await db.from("profiles").delete().eq("id", uid);
  if (error) return alert("退会処理に失敗しました: " + error.message);
  await db.auth.signOut();
  document.getElementById("profile-panel").classList.add("hidden");
});

// ---------- 初期表示 ----------
async function syncSession(newSession) {
  session = newSession;
  myProfile = null;
  if (session) {
    const { data } = await db.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    myProfile = data || null;
  }
  refreshAuthUI();
  await loadAll();
}

if (db) {
  db.auth.getSession().then(({ data }) => syncSession(data.session));
  db.auth.onAuthStateChange((_event, newSession) => {
    if ((newSession?.user?.id || null) !== (session?.user?.id || null) || (newSession && !session)) {
      document.getElementById("auth-panel").classList.add("hidden");
      syncSession(newSession);
    }
  });
  loadAll();
}
