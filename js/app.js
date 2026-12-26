// ============================================================
// LT会サポート アプリ本体
// データの保存先は Supabase（PostgreSQL + Storage）。
// メンバー登録・参加記録・発表登録はすべて画面からの手動操作です。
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
  // 設定未完了、またはライブラリ（CDN）の読み込み失敗時はこちらに落とす
  document.getElementById("setup-warning").classList.remove("hidden");
}

const STORAGE_BUCKET = "slides";
const AVATARS_BUCKET = "avatars";
let currentEventId = null;
let currentEvent = null;

// ---------- 日付入力（flatpickr：カレンダー付きテキスト入力） ----------
// 保存形式は "Y-m-d H:i"（DB側は timestamp 型）。表示は fmtEventDate で整形する。
let fpCreate = null, fpEdit = null;
if (window.flatpickr) {
  const fpOpts = {
    locale: "ja",
    dateFormat: "Y-m-d H:i",
    enableTime: true,
    time_24hr: true,
    allowInput: true,
    disableMobile: true
  };
  fpCreate = flatpickr("#event-date", fpOpts);
  fpEdit = flatpickr("#edit-date", fpOpts);
}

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

function fileUrl(filePath) {
  if (!filePath) return null;
  return db.storage.from(STORAGE_BUCKET).getPublicUrl(filePath).data.publicUrl;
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

async function fetchProfiles() {
  const { data, error } = await db.from("profiles").select("*").order("display_name");
  if (error) throw error;
  return data;
}

async function fetchEvents() {
  const { data, error } = await db
    .from("events").select("*")
    .order("event_date", { ascending: false });
  if (error) throw error;
  return data;
}

// ---------- タブ切り替え ----------
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
});

function showTab(name) {
  document.querySelectorAll(".tab").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === name));
  // パネル一覧は DOM から導出する（ハードコード一覧と HTML のずれ防止）
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("hidden", p.id !== "tab-" + name);
  });
  if (name === "events") loadEvents();
  if (name === "members") loadMembers();
  if (name === "history") loadHistory();
}

// ---------- 開催回一覧 ----------
async function loadEvents() {
  if (!db || !adminVerified) return;
  const list = document.getElementById("event-list");
  list.innerHTML = "<li>読み込み中…</li>";
  try {
    const events = await fetchEvents();
    if (events.length === 0) {
      list.innerHTML = "<li class='muted'>まだ開催回がありません</li>";
      return;
    }
    list.innerHTML = "";
    for (const ev of events) {
      const { count } = await db
        .from("talks").select("*", { count: "exact", head: true })
        .eq("event_id", ev.id);
      const li = document.createElement("li");
      li.className = "clickable";
      li.innerHTML =
        `<span><strong>${esc(ev.title)}</strong> <span class="muted">${esc(fmtEventDate(ev.event_date))}</span></span>` +
        `<span class="badge">発表 ${count ?? 0} 件</span>`;
      li.addEventListener("click", () => openEvent(ev));
      list.appendChild(li);
    }
  } catch (e) {
    list.innerHTML = `<li>読み込みに失敗しました: ${esc(e.message)}</li>`;
  }
}

document.getElementById("event-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return alert("Supabaseが未設定です");
  const { error } = await db.from("events").insert({
    event_date: document.getElementById("event-date").value,
    title: document.getElementById("event-title").value.trim(),
    theme: document.getElementById("event-theme").value.trim() || null,
    body: document.getElementById("event-body").value.trim() || null
  });
  if (error) return alert("作成に失敗しました: " + error.message);
  e.target.reset();
  if (fpCreate) fpCreate.clear();
  loadEvents();
});

// ---------- 開催回詳細 ----------
async function openEvent(ev) {
  currentEventId = ev.id;
  currentEvent = ev;
  document.getElementById("detail-title").textContent = ev.title;
  document.getElementById("detail-meta").textContent =
    fmtEventDate(ev.event_date) + (ev.theme ? " ／ " + ev.theme : "");
  const bodyEl = document.getElementById("detail-body");
  bodyEl.textContent = ev.body || "";
  bodyEl.classList.toggle("hidden", !ev.body);
  if (fpEdit) fpEdit.setDate(ev.event_date.replace("T", " "), false);
  else document.getElementById("edit-date").value = ev.event_date.replace("T", " ").slice(0, 16);
  document.getElementById("edit-title").value = ev.title;
  document.getElementById("edit-theme").value = ev.theme || "";
  document.getElementById("edit-body").value = ev.body || "";
  showTab("event-detail");
  await loadDetailTalks(ev.id);
}

document.getElementById("back-to-events").addEventListener("click", () => showTab("events"));

// ---------- 開催回の編集・削除 ----------
document.getElementById("event-edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db || !currentEventId) return;
  const updated = {
    event_date: document.getElementById("edit-date").value,
    title: document.getElementById("edit-title").value.trim(),
    theme: document.getElementById("edit-theme").value.trim() || null,
    body: document.getElementById("edit-body").value.trim() || null
  };
  const { error } = await db.from("events").update(updated).eq("id", currentEventId);
  if (error) return alert("保存に失敗しました: " + error.message);
  currentEvent = { ...currentEvent, ...updated };
  document.getElementById("detail-title").textContent = updated.title;
  document.getElementById("detail-meta").textContent =
    fmtEventDate(updated.event_date) + (updated.theme ? " ／ " + updated.theme : "");
  const bodyEl = document.getElementById("detail-body");
  bodyEl.textContent = updated.body || "";
  bodyEl.classList.toggle("hidden", !updated.body);
  alert("開催回を更新しました");
});

document.getElementById("delete-event").addEventListener("click", async () => {
  if (!db || !currentEventId) return;
  if (!confirm("この開催回を削除しますか？\n参加記録・発表・スライドファイルもすべて削除されます。")) return;
  // 先にスライドファイルを Storage から削除する（DB側は外部キー cascade で消える）
  const { data: talks } = await db
    .from("talks").select("file_path").eq("event_id", currentEventId);
  const paths = (talks || []).map((t) => t.file_path).filter(Boolean);
  if (paths.length > 0) {
    const { error: rmErr } = await db.storage.from(STORAGE_BUCKET).remove(paths);
    if (rmErr) return alert("ファイルの削除に失敗しました: " + rmErr.message);
  }
  const { error } = await db.from("events").delete().eq("id", currentEventId);
  if (error) return alert("削除に失敗しました: " + error.message);
  currentEventId = null;
  currentEvent = null;
  showTab("events");
});

// スライドのアップロード検証（参加者画面と同一ルール。バケット側の制限と対応）
const SLIDE_MAX_BYTES = 40 * 1024 * 1024;
const SLIDE_EXTS = ["pdf", "pptx", "key", "png", "jpg", "jpeg", "gif", "webp", "md", "txt", "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "mpg", "mpeg", "3gp"];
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

async function loadDetailTalks(eventId) {
  const list = document.getElementById("detail-talks");
  list.innerHTML = "読み込み中…";
  const { data, error } = await db
    .from("talks")
    .select("*, profiles(display_name, icon_path)")
    .eq("event_id", eventId)
    .order("created_at");
  if (error) { list.innerHTML = "読み込みに失敗しました"; return; }
  if (data.length === 0) {
    list.innerHTML = "<li class='muted'>まだ発表が登録されていません</li>";
    return;
  }
  list.innerHTML = "";
  for (const t of data) {
    const li = document.createElement("li");
    let fileHtml = "";
    if (t.file_path) {
      const url = fileUrl(t.file_path);
      fileHtml = ` <a class="file-link slide-link" href="${esc(url)}" target="_blank" rel="noopener"><span class="material-symbols-rounded">attach_file</span> ${esc(t.file_name || "ファイル")}</a>`;
    }
    li.innerHTML = `<span><strong>${esc(t.title)}</strong>${fileHtml} <span class="muted">${avatarHtml(t.profiles, t.profiles?.display_name)}${esc(t.profiles?.display_name || "?")}</span></span>`;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "link-btn";
    edit.innerHTML = '<span class="material-symbols-rounded">edit</span>編集';
    edit.addEventListener("click", () => renderAdminTalkEdit(li, t, eventId));
    li.appendChild(edit);
    const del = document.createElement("button");
    del.className = "danger";
    del.textContent = "削除";
    del.addEventListener("click", async () => {
      if (!confirm("この発表を削除しますか？")) return;
      if (t.file_path) await db.storage.from(STORAGE_BUCKET).remove([t.file_path]);
      await db.from("talks").delete().eq("id", t.id);
      loadDetailTalks(eventId);
    });
    li.appendChild(del);
    list.appendChild(li);
  }
}

// 管理者による発表の編集（タイトルとスライドファイル）。過去の開催回でも編集できる。
function renderAdminTalkEdit(li, t, eventId) {
  li.innerHTML =
    `<form class="talk-edit-form">` +
    `<label>タイトル（必須） <input type="text" name="title" value="${esc(t.title)}" required></label>` +
    (t.file_path
      ? `<p class="muted">現在のファイル：${esc(t.file_name || "スライド")}</p>` +
        `<label>差し替える場合だけ選択 <input type="file" name="file" accept=".pdf,.pptx,.key,.png,.jpg,.jpeg,.gif,.webp,.md,.txt,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.mpg,.mpeg,.3gp,video/*"></label>` +
        `<label class="inline-check"><input type="checkbox" name="remove-file"> ファイルを削除する（タイトルだけ残す）</label>`
      : `<label>スライドファイル（任意） <input type="file" name="file" accept=".pdf,.pptx,.key,.png,.jpg,.jpeg,.gif,.webp,.md,.txt,.heic,.heif,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.mpg,.mpeg,.3gp,video/*"></label><p class="muted">対応形式：pdf／pptx／key／png／jpg／gif／webp／md／txt／mp4／mov／webm等の動画（40MBまで）<br>HEIC／HEIFの写真は、アップロード時にJPEGへ自動変換されます。</p>`) +
    `<button type="submit"><span class="material-symbols-rounded">check</span>保存する</button> ` +
    `<button type="button" class="link-btn" data-cancel>キャンセル</button>` +
    `</form>`;
  const form = li.querySelector("form");
  form.querySelector("[data-cancel]").addEventListener("click", () => loadDetailTalks(eventId));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const title = String(fd.get("title") || "").trim();
    if (!title) return alert("タイトルを入力してください。");
    const file = fd.get("file");
    const hasFile = !!file && file.size > 0;
    const removeFile = fd.get("remove-file") === "on";
    let filePath = t.file_path;
    let fileName = t.file_name;
    let oldPathToDelete = null;
    let uploadFile = file;
    if (hasFile) {
      try { uploadFile = await convertHeicIfNeeded(file); } catch (e) { return alert(e.message); }
      const vErr = validateSlideFile(uploadFile);
      if (vErr) return alert(vErr);
      // ファイルは発表者本人のフォルダへ置く（管理者は上書き可のポリシー）
      const path = `${t.user_id}/${t.event_id}/${Date.now()}_${safeStorageName(uploadFile.name)}`;
      const { error: upErr } = await db.storage.from(STORAGE_BUCKET).upload(path, uploadFile);
      if (upErr) return alert("ファイルのアップロードに失敗しました: " + upErr.message);
      filePath = path;
      fileName = uploadFile.name;
      if (t.file_path) oldPathToDelete = t.file_path;
    } else if (removeFile) {
      filePath = null;
      fileName = null;
      if (t.file_path) oldPathToDelete = t.file_path;
    }
    const { error } = await db.from("talks")
      .update({ title, file_path: filePath, file_name: fileName })
      .eq("id", t.id);
    if (error) return alert("保存に失敗しました: " + error.message);
    if (oldPathToDelete) await db.storage.from(STORAGE_BUCKET).remove([oldPathToDelete]);
    loadDetailTalks(eventId);
  });
}

// ---------- 参加者一覧（参照のみ） ----------
// 参加者の登録・退会は参加者本人が参加者用ページで行う。
// 管理画面では一覧とランキングの参照だけを行う。
async function loadMembers() {
  if (!db || !adminVerified) return;
  const tbody = document.querySelector("#member-table tbody");
  tbody.innerHTML = "<tr><td colspan='5'>読み込み中…</td></tr>";
  try {
    const profiles = await fetchProfiles();
    const { data: att } = await db.from("attendances").select("user_id");
    const { data: talks } = await db.from("talks").select("user_id");
    const attCount = {}, talkCount = {};
    (att || []).forEach((a) => attCount[a.user_id] = (attCount[a.user_id] || 0) + 1);
    (talks || []).forEach((t) => talkCount[t.user_id] = (talkCount[t.user_id] || 0) + 1);

    // 発表回数→参加回数の順でランキング表示
    const rows = profiles
      .map((p) => ({ ...p, att: attCount[p.id] || 0, talk: talkCount[p.id] || 0 }))
      .sort((a, b) => b.talk - a.talk || b.att - a.att || a.display_name.localeCompare(b.display_name));

    tbody.innerHTML = "";
    if (rows.length === 0) {
      tbody.innerHTML = "<tr><td colspan='5' class='muted'>参加者が未登録です</td></tr>";
      return;
    }
    for (const p of rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${avatarHtml(p, p.display_name)}${esc(p.display_name)}</td><td>${esc(p.discord_id || "")}</td><td>${p.att}</td><td>${p.talk}</td>`;
      const td = document.createElement("td");
      const editBtn = document.createElement("button");
      editBtn.className = "link-btn";
      editBtn.textContent = "編集";
      editBtn.addEventListener("click", () => openParticipantEdit(p));
      const delBtn = document.createElement("button");
      delBtn.className = "danger";
      delBtn.textContent = "削除";
      delBtn.addEventListener("click", () => deleteParticipant(p));
      td.appendChild(editBtn);
      td.appendChild(delBtn);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan='5'>読み込みに失敗しました: ${esc(e.message)}</td></tr>`;
  }
}

// ---------- 参加者情報の編集・削除（管理者） ----------
let editingParticipantId = null;

function openParticipantEdit(p) {
  editingParticipantId = p.id;
  document.getElementById("pedit-name").value = p.display_name;
  document.getElementById("pedit-discord").value = p.discord_id || "";
  const card = document.getElementById("participant-edit-card");
  card.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.getElementById("pedit-cancel").addEventListener("click", () => {
  editingParticipantId = null;
  document.getElementById("participant-edit-card").classList.add("hidden");
});

document.getElementById("participant-edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db || !editingParticipantId) return;
  const displayName = document.getElementById("pedit-name").value.trim();
  const discordId = document.getElementById("pedit-discord").value.trim() || null;
  if (!displayName) return alert("表示名を入力してください");
  const { error } = await db.from("profiles")
    .update({ display_name: displayName, discord_id: discordId })
    .eq("id", editingParticipantId);
  if (error) return alert("保存に失敗しました: " + error.message);
  editingParticipantId = null;
  document.getElementById("participant-edit-card").classList.add("hidden");
  loadMembers();
  fillUserSuggest();
});

async function deleteParticipant(p) {
  if (!db) return;
  const ok = confirm(
    `警告：「${p.display_name}」を削除しますか？\n\n` +
    "その人の発表・参加記録もすべて削除され、スライドファイルとアイコンも削除されます。\n" +
    "この操作は取り消せません。\n" +
    "（ログインアカウント自体は残るため、再ログインするとプロフィールの再作成を求められます）"
  );
  if (!ok) return;
  // 発表に紐づくファイルを先に消す（プロフィール削除でレコードは cascade 削除される）
  const { data: talks } = await db.from("talks").select("file_path").eq("user_id", p.id);
  const paths = (talks || []).map((t) => t.file_path).filter(Boolean);
  if (paths.length > 0) await db.storage.from(STORAGE_BUCKET).remove(paths);
  if (p.icon_path) await db.storage.from(AVATARS_BUCKET).remove([p.icon_path]);
  const { error } = await db.from("profiles").delete().eq("id", p.id);
  if (error) return alert("削除に失敗しました: " + error.message);
  if (editingParticipantId === p.id) {
    editingParticipantId = null;
    document.getElementById("participant-edit-card").classList.add("hidden");
  }
  loadMembers();
  fillUserSuggest();
}

// 検索欄のユーザーサジェスト（過去の発表タブ）
async function fillUserSuggest() {
  if (!db || !adminVerified) return;
  const dl = document.getElementById("history-user-suggest");
  if (!dl) return;
  try {
    const profiles = await fetchProfiles();
    dl.innerHTML = profiles
      .map((p) => `<option value="${esc(p.display_name)}"></option>`)
      .join("");
  } catch { /* サジェストは補助機能なので失敗しても無視 */ }
}

// ---------- 過去の発表 ----------
document.getElementById("history-search").addEventListener("input", loadHistory);

async function loadHistory() {
  if (!db || !adminVerified) return;
  const q = document.getElementById("history-search").value.trim().toLowerCase();
  const list = document.getElementById("history-list");
  list.innerHTML = "<li>読み込み中…</li>";
  const { data, error } = await db
    .from("talks")
    .select("*, profiles(display_name, icon_path), events(title, event_date)")
    .order("created_at", { ascending: false });
  if (error) { list.innerHTML = "<li>読み込みに失敗しました</li>"; return; }
  const filtered = data.filter((t) =>
    !q ||
    t.title.toLowerCase().includes(q) ||
    (t.profiles?.display_name || "").toLowerCase().includes(q));
  if (filtered.length === 0) {
    list.innerHTML = "<li class='muted'>該当する発表がありません</li>";
    return;
  }
  list.innerHTML = "";
  for (const t of filtered) {
    const li = document.createElement("li");
    let fileHtml = "";
    if (t.file_path) {
      const url = fileUrl(t.file_path);
      fileHtml = ` <a class="file-link slide-link" href="${esc(url)}" target="_blank" rel="noopener"><span class="material-symbols-rounded">attach_file</span> ${esc(t.file_name || "ファイル")}</a>`;
    }
    li.innerHTML =
      `<span><strong>${esc(t.title)}</strong><br>` +
      `<span class="muted">${avatarHtml(t.profiles, t.profiles?.display_name)}${esc(t.profiles?.display_name || "?")} ／ ${esc(t.events?.title || "")}（${esc(fmtEventDate(t.events?.event_date || ""))}）</span></span>` +
      `<span>${fileHtml}</span>`;
    list.appendChild(li);
  }
}

// ---------- 認証（Supabase Auth） ----------
// 管理画面はログイン必須で、さらに profiles.is_admin = true のアカウントだけが
// 本体を表示できる。一般参加者のアカウントでログインしても管理画面には入れない
// （参加者用ページと同一オリジンのため、セッション自体は破棄しない）。
// 書き込み権限は RLS 側でも管理者のみに制限されている（画面制御は二重の防御）。
let adminSession = null;
let adminVerified = false;
let verifiedAdminId = null;
let authCheckSeq = 0;

function showLoginView() {
  document.getElementById("login-view").classList.remove("hidden");
  document.getElementById("not-admin-view").classList.add("hidden");
  document.getElementById("auth-bar").classList.add("hidden");
  document.getElementById("pw-change-panel").classList.add("hidden");
  document.querySelectorAll(".requires-auth").forEach((el) => el.classList.add("hidden"));
}

function showAdminView(session) {
  document.getElementById("login-view").classList.add("hidden");
  document.getElementById("not-admin-view").classList.add("hidden");
  document.getElementById("auth-bar").classList.remove("hidden");
  document.querySelectorAll(".requires-auth").forEach((el) => el.classList.remove("hidden"));
  document.getElementById("user-email").textContent = session.user.email;
  refreshPasskeyRegisterBtn(document.getElementById("passkey-register-btn"), session.user.id);
}

function showNotAdminView(message) {
  document.getElementById("login-view").classList.add("hidden");
  document.getElementById("auth-bar").classList.add("hidden");
  document.getElementById("pw-change-panel").classList.add("hidden");
  document.querySelectorAll(".requires-auth").forEach((el) => el.classList.add("hidden"));
  if (message) document.getElementById("not-admin-message").textContent = message;
  document.getElementById("not-admin-view").classList.remove("hidden");
}

async function applyAuthUI(session) {
  adminSession = session;
  const seq = ++authCheckSeq;
  if (!session) {
    adminVerified = false;
    verifiedAdminId = null;
    showLoginView();
    return;
  }
  // 同一ユーザーの再通知（トークン更新など）では再確認しない
  if (adminVerified && verifiedAdminId === session.user.id) {
    showAdminView(session);
    return;
  }
  // 確認が終わるまで本体は表示しない
  showNotAdminView("管理者権限を確認しています…");
  const { data, error } = await db
    .from("profiles").select("is_admin")
    .eq("id", session.user.id)
    .maybeSingle();
  if (seq !== authCheckSeq) return; // 後続の認証状態変化に追い越された
  if (error) {
    adminVerified = false;
    verifiedAdminId = null;
    showNotAdminView("管理者権限の確認に失敗しました。通信環境を確認して、ページを再読み込みしてください。");
    return;
  }
  if (data?.is_admin === true) {
    adminVerified = true;
    verifiedAdminId = session.user.id;
    showAdminView(session);
    loadEvents();
    fillUserSuggest();
  } else {
    adminVerified = false;
    verifiedAdminId = null;
    showNotAdminView("このアカウントには管理者権限がないため、管理画面は利用できません。参加者の方は参加者用ページをご覧ください。");
  }
}

document.getElementById("not-admin-logout-btn").addEventListener("click", async () => {
  if (!db) return;
  await db.auth.signOut();
});

// メール認証は非常時のみ：普段は隠し、トグルで開く
document.getElementById("magiclink-toggle").addEventListener("click", () => {
  document.getElementById("login-form").classList.toggle("hidden");
});

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const email = document.getElementById("login-email").value.trim();
  const errBox = document.getElementById("login-error");
  const sentBox = document.getElementById("login-sent");
  errBox.textContent = "";
  sentBox.classList.add("hidden");
  // マジックリンク方式：パスワード不要。リンクを開くとログイン状態になる。
  // shouldCreateUser: false で、登録済み管理者以外はリンクを発行しない。
  const { error } = await db.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: new URL("admin.html", window.location.href).href,
      shouldCreateUser: false
    }
  });
  if (error) {
    errBox.textContent = "送信に失敗しました。登録済みの管理者メールアドレスか確認してください。";
  } else {
    sentBox.classList.remove("hidden");
  }
  // リンクを開いて戻ってきたら onAuthStateChange 側で画面が切り替わる
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  if (!db) return;
  document.getElementById("pw-change-panel").classList.add("hidden");
  await db.auth.signOut();
});

// サーバー側のパスワード要件（Supabase Auth の設定）と揃えたチェック。
// 要件：10文字以上＋英小文字・英大文字・数字をそれぞれ1文字以上。
const PASSWORD_RULE_MESSAGE = "パスワードは10文字以上で、英大文字・英小文字・数字をそれぞれ1文字以上含めてください。";
function validatePassword(pw) {
  if (pw.length < 10) return PASSWORD_RULE_MESSAGE;
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw)) return PASSWORD_RULE_MESSAGE;
  return null;
}

// ---------- パスワード変更（ログイン中） ----------
document.getElementById("pw-change-btn").addEventListener("click", () => {
  document.getElementById("pw-change-panel").classList.toggle("hidden");
});

document.getElementById("pw-change-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const newPw = document.getElementById("pw-new").value;
  const errBox = document.getElementById("pw-change-error");
  const doneBox = document.getElementById("pw-change-done");
  errBox.textContent = "";
  doneBox.classList.add("hidden");
  const pwErr = validatePassword(newPw);
  if (pwErr) {
    errBox.textContent = pwErr;
    return;
  }
  const { error } = await db.auth.updateUser({ password: newPw });
  if (error) {
    errBox.textContent = "変更に失敗しました。いったんログアウトして、ログインし直してからお試しください。";
    return;
  }
  doneBox.classList.remove("hidden");
  document.getElementById("pw-new").value = "";
});

// ---------- パスワードログイン（非常用） ----------
// メール送信レート制限でマジックリンクが使えない場合の予備手段。
// アカウント作成は無効化済みで、パスワードは管理者ユーザーのものだけが有効。
document.getElementById("password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const email = document.getElementById("pw-email").value.trim();
  const password = document.getElementById("pw-password").value;
  const errBox = document.getElementById("password-error");
  errBox.textContent = "";
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) {
    errBox.textContent = "ログインに失敗しました。メールアドレスとパスワードを確認してください。";
  }
  // 成功時は onAuthStateChange 側で画面が切り替わる
});

// ---------- パスキー（Supabase Auth の実験的サポート） ----------
// 登録はログイン済みの管理者のみ。ログインは discoverable credential 方式で
// メールアドレス不要。未対応環境ではボタンを隠す。
if (!window.PublicKeyCredential || !db?.auth?.signInWithPasskey) {
  document.getElementById("passkey-login-btn")?.classList.add("hidden");
  document.getElementById("passkey-register-btn")?.classList.add("hidden");
}

document.getElementById("passkey-login-btn").addEventListener("click", async () => {
  if (!db) return;
  const errBox = document.getElementById("passkey-error");
  errBox.textContent = "";
  try {
    const { error } = await db.auth.signInWithPasskey();
    if (error) {
      errBox.textContent = "パスキーでのログインに失敗しました。認証ダイアログを最後まで完了して、もう一度お試しください。";
    }
    // 成功時は onAuthStateChange 側で画面が切り替わる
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

document.getElementById("passkey-register-btn").addEventListener("click", async () => {
  if (!db) return;
  try {
    const { data, error } = await db.auth.registerPasskey();
    if (error) {
      // このデバイスに登録済みの場合はOSが重複を弾く。その場合は登録済みとして扱う
      if (/previously registered|InvalidState|already/i.test(error.message || "") || error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
        await recordPasskeyMark(adminSession?.user?.id, null);
        refreshPasskeyRegisterBtn(document.getElementById("passkey-register-btn"), adminSession?.user?.id);
        return alert("このデバイスにはすでにパスキーが登録されています。");
      }
      return alert("パスキーの登録に失敗しました。認証ダイアログを最後まで完了して、もう一度お試しください。");
    }
    await recordPasskeyMark(adminSession?.user?.id, data);
    refreshPasskeyRegisterBtn(document.getElementById("passkey-register-btn"), adminSession?.user?.id);
    alert("パスキーを登録しました。次回からパスキーでログインできます。");
  } catch {
    alert("パスキーの登録に失敗しました。");
  }
});

// ---------- 初期表示 ----------
if (db) {
  db.auth.getSession().then(({ data }) => applyAuthUI(data.session));
  db.auth.onAuthStateChange((_event, session) => applyAuthUI(session));
}
