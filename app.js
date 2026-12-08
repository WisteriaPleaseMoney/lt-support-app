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
if (isConfigured) {
  db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
} else {
  document.getElementById("setup-warning").classList.remove("hidden");
}

const STORAGE_BUCKET = "slides";
let currentEventId = null;

// ---------- ユーティリティ ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function fileUrl(filePath) {
  if (!filePath) return null;
  return db.storage.from(STORAGE_BUCKET).getPublicUrl(filePath).data.publicUrl;
}

async function fetchMembers() {
  const { data, error } = await db.from("members").select("*").order("name");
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
  ["events", "event-detail", "members", "history"].forEach((t) => {
    document.getElementById("tab-" + t).classList.toggle("hidden", t !== name);
  });
  if (name === "events") loadEvents();
  if (name === "members") loadMembers();
  if (name === "history") loadHistory();
}

// ---------- 開催回一覧 ----------
async function loadEvents() {
  if (!db) return;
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
        `<span><strong>${esc(ev.title)}</strong> <span class="muted">${esc(ev.event_date)}</span></span>` +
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
    memo: document.getElementById("event-memo").value.trim() || null
  });
  if (error) return alert("作成に失敗しました: " + error.message);
  e.target.reset();
  loadEvents();
});

// ---------- 開催回詳細 ----------
async function openEvent(ev) {
  currentEventId = ev.id;
  document.getElementById("detail-title").textContent = ev.title;
  document.getElementById("detail-meta").textContent =
    ev.event_date + (ev.memo ? " ／ " + ev.memo : "");
  showTab("event-detail");
  await loadAttendance(ev.id);
  await loadTalkFormMembers();
  await loadDetailTalks(ev.id);
}

document.getElementById("back-to-events").addEventListener("click", () => showTab("events"));

async function loadAttendance(eventId) {
  const box = document.getElementById("attendance-list");
  box.innerHTML = "読み込み中…";
  const members = await fetchMembers();
  const { data: att, error } = await db
    .from("attendances").select("member_id").eq("event_id", eventId);
  if (error) { box.innerHTML = "読み込みに失敗しました"; return; }
  const attended = new Set(att.map((a) => a.member_id));
  box.innerHTML = "";
  if (members.length === 0) {
    box.innerHTML = "<span class='muted'>メンバーが未登録です。「メンバー」タブから登録してください。</span>";
    return;
  }
  for (const m of members) {
    const label = document.createElement("label");
    label.innerHTML =
      `<input type="checkbox" value="${m.id}" ${attended.has(m.id) ? "checked" : ""}> ${esc(m.name)}`;
    box.appendChild(label);
  }
}

document.getElementById("save-attendance").addEventListener("click", async () => {
  if (!db || !currentEventId) return;
  const checked = [...document.querySelectorAll("#attendance-list input:checked")]
    .map((i) => i.value);
  // いったん全削除してから再登録（シンプルな同期方式）
  const { error: delErr } = await db
    .from("attendances").delete().eq("event_id", currentEventId);
  if (delErr) return alert("保存に失敗しました: " + delErr.message);
  if (checked.length > 0) {
    const rows = checked.map((memberId) => ({ event_id: currentEventId, member_id: memberId }));
    const { error } = await db.from("attendances").insert(rows);
    if (error) return alert("保存に失敗しました: " + error.message);
  }
  alert("参加者を保存しました");
});

async function loadTalkFormMembers() {
  const sel = document.getElementById("talk-member");
  const members = await fetchMembers();
  sel.innerHTML = members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
}

document.getElementById("talk-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db || !currentEventId) return;
  const memberId = document.getElementById("talk-member").value;
  const theme = document.getElementById("talk-theme").value.trim();
  const fileInput = document.getElementById("talk-file");
  let filePath = null, fileName = null;

  if (fileInput.files.length > 0) {
    const file = fileInput.files[0];
    fileName = file.name;
    // パスは event_id / タイムスタンプ_ファイル名（日本語名はそのまま保持）
    filePath = `${currentEventId}/${Date.now()}_${file.name}`;
    const { error: upErr } = await db.storage
      .from(STORAGE_BUCKET).upload(filePath, file);
    if (upErr) return alert("ファイルのアップロードに失敗しました: " + upErr.message);
  }

  const { error } = await db.from("talks").insert({
    event_id: currentEventId,
    member_id: memberId,
    theme,
    file_path: filePath,
    file_name: fileName
  });
  if (error) return alert("発表の登録に失敗しました: " + error.message);

  // 発表者は自動で参加者にも含める
  await db.from("attendances")
    .upsert({ event_id: currentEventId, member_id: memberId });

  e.target.reset();
  await loadAttendance(currentEventId);
  await loadDetailTalks(currentEventId);
});

async function loadDetailTalks(eventId) {
  const list = document.getElementById("detail-talks");
  list.innerHTML = "読み込み中…";
  const { data, error } = await db
    .from("talks")
    .select("*, members(name)")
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
      fileHtml = ` <a class="file-link" href="${url}" target="_blank" rel="noopener">📎 ${esc(t.file_name || "ファイル")}</a>`;
    }
    li.innerHTML = `<span><strong>${esc(t.members?.name || "?")}</strong>：${esc(t.theme)}${fileHtml}</span>`;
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

// ---------- メンバー管理 ----------
document.getElementById("member-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return alert("Supabaseが未設定です");
  const name = document.getElementById("member-name").value.trim();
  const { error } = await db.from("members").insert({ name });
  if (error) return alert("登録に失敗しました: " + error.message);
  e.target.reset();
  loadMembers();
});

async function loadMembers() {
  if (!db) return;
  const tbody = document.querySelector("#member-table tbody");
  tbody.innerHTML = "<tr><td colspan='4'>読み込み中…</td></tr>";
  try {
    const members = await fetchMembers();
    const { data: att } = await db.from("attendances").select("member_id");
    const { data: talks } = await db.from("talks").select("member_id");
    const attCount = {}, talkCount = {};
    (att || []).forEach((a) => attCount[a.member_id] = (attCount[a.member_id] || 0) + 1);
    (talks || []).forEach((t) => talkCount[t.member_id] = (talkCount[t.member_id] || 0) + 1);

    // 発表回数→参加回数の順でランキング表示
    const rows = members
      .map((m) => ({ ...m, att: attCount[m.id] || 0, talk: talkCount[m.id] || 0 }))
      .sort((a, b) => b.talk - a.talk || b.att - a.att || a.name.localeCompare(b.name));

    tbody.innerHTML = "";
    if (rows.length === 0) {
      tbody.innerHTML = "<tr><td colspan='4' class='muted'>メンバーが未登録です</td></tr>";
      return;
    }
    for (const m of rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${esc(m.name)}</td><td>${m.att}</td><td>${m.talk}</td>`;
      const td = document.createElement("td");
      const del = document.createElement("button");
      del.className = "danger";
      del.textContent = "削除";
      del.addEventListener("click", async () => {
        if (!confirm(`「${m.name}」を削除しますか？（参加記録・発表も一緒に削除されます）`)) return;
        await db.from("members").delete().eq("id", m.id);
        loadMembers();
      });
      td.appendChild(del);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan='4'>読み込みに失敗しました: ${esc(e.message)}</td></tr>`;
  }
}

// ---------- 過去の発表 ----------
document.getElementById("history-search").addEventListener("input", loadHistory);

async function loadHistory() {
  if (!db) return;
  const q = document.getElementById("history-search").value.trim().toLowerCase();
  const list = document.getElementById("history-list");
  list.innerHTML = "<li>読み込み中…</li>";
  const { data, error } = await db
    .from("talks")
    .select("*, members(name), events(title, event_date)")
    .order("created_at", { ascending: false });
  if (error) { list.innerHTML = "<li>読み込みに失敗しました</li>"; return; }
  const filtered = data.filter((t) =>
    !q ||
    t.theme.toLowerCase().includes(q) ||
    (t.members?.name || "").toLowerCase().includes(q));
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
      fileHtml = ` <a class="file-link" href="${url}" target="_blank" rel="noopener">📎 ${esc(t.file_name || "ファイル")}</a>`;
    }
    li.innerHTML =
      `<span><strong>${esc(t.theme)}</strong><br>` +
      `<span class="muted">${esc(t.members?.name || "?")} ／ ${esc(t.events?.title || "")}（${esc(t.events?.event_date || "")}）</span></span>` +
      `<span>${fileHtml}</span>`;
    list.appendChild(li);
  }
}

// ---------- 初期表示 ----------
if (db) loadEvents();
