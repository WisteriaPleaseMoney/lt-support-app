// ============================================================
// LT会サポート 参加者用ページ（閲覧のみ）
// anon キーで読み取りだけを行う。書き込みは RLS で禁止されている。
// ============================================================

const cfg = window.LT_CONFIG || {};
const isConfigured =
  cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("xxxxxxxxxxxx") &&
  cfg.SUPABASE_ANON_KEY && cfg.SUPABASE_ANON_KEY !== "YOUR_SUPABASE_ANON_KEY";

let db = null;
if (isConfigured && window.supabase) {
  db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
} else {
  // 設定未完了、またはライブラリ（CDN）の読み込み失敗時はこちらに落とす
  document.getElementById("setup-warning").classList.remove("hidden");
}

const STORAGE_BUCKET = "slides";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function fileUrl(filePath) {
  if (!filePath) return null;
  return db.storage.from(STORAGE_BUCKET).getPublicUrl(filePath).data.publicUrl;
}

let allTalks = [];

async function loadViewer() {
  if (!db) return;
  const box = document.getElementById("view-events");
  box.innerHTML = "<p class='muted'>読み込み中…</p>";
  try {
    const { data: events, error: evErr } = await db
      .from("events").select("*").order("event_date", { ascending: false });
    if (evErr) throw evErr;
    const { data: talks, error: tErr } = await db
      .from("talks").select("*, members(name)").order("created_at");
    if (tErr) throw tErr;
    allTalks = talks;

    if (events.length === 0) {
      box.innerHTML = "<p class='muted'>まだ開催回がありません</p>";
    } else {
      box.innerHTML = "";
      for (const ev of events) {
        const section = document.createElement("section");
        const evTalks = talks.filter((t) => t.event_id === ev.id);
        const items = evTalks.length === 0
          ? "<li class='muted'>発表はまだ登録されていません</li>"
          : evTalks.map((t) => {
              const link = t.file_path
                ? ` <a class="file-link slide-link" href="${fileUrl(t.file_path)}" target="_blank" rel="noopener"><span class="material-symbols-rounded">attach_file</span> ${esc(t.file_name || "スライド")}</a>`
                : "";
              return `<li data-talk-id="${t.id}"><span><strong>${esc(t.members?.name || "?")}</strong>：${esc(t.theme)}${link}</span></li>`;
            }).join("");
        section.innerHTML =
          `<h3>${esc(ev.title)} <span class="muted">${esc(ev.event_date)}</span></h3>` +
          (ev.memo ? `<p class="muted">${esc(ev.memo)}</p>` : "") +
          `<ul class="list">${items}</ul>`;
        box.appendChild(section);
      }
    }
    await loadRanking();
    applySearch();
  } catch (e) {
    box.innerHTML = `<p>読み込みに失敗しました: ${esc(e.message)}</p>`;
  }
}

async function loadRanking() {
  const tbody = document.querySelector("#view-member-table tbody");
  const { data: members, error } = await db.from("members").select("*").order("name");
  if (error) { tbody.innerHTML = "<tr><td colspan='3'>読み込みに失敗しました</td></tr>"; return; }
  const { data: att } = await db.from("attendances").select("member_id");
  const { data: talks } = await db.from("talks").select("member_id");
  const attCount = {}, talkCount = {};
  (att || []).forEach((a) => attCount[a.member_id] = (attCount[a.member_id] || 0) + 1);
  (talks || []).forEach((t) => talkCount[t.member_id] = (talkCount[t.member_id] || 0) + 1);
  const rows = members
    .map((m) => ({ ...m, att: attCount[m.id] || 0, talk: talkCount[m.id] || 0 }))
    .sort((a, b) => b.talk - a.talk || b.att - a.att || a.name.localeCompare(b.name));
  tbody.innerHTML = rows.length === 0
    ? "<tr><td colspan='3' class='muted'>メンバーが未登録です</td></tr>"
    : rows.map((m) => `<tr><td>${esc(m.name)}</td><td>${m.att}</td><td>${m.talk}</td></tr>`).join("");
}

function applySearch() {
  const q = document.getElementById("view-search").value.trim().toLowerCase();
  document.querySelectorAll("#view-events li[data-talk-id]").forEach((li) => {
    const t = allTalks.find((x) => x.id === li.dataset.talkId);
    const hit = !q || !t ||
      t.theme.toLowerCase().includes(q) ||
      (t.members?.name || "").toLowerCase().includes(q);
    li.style.display = hit ? "" : "none";
  });
}

document.getElementById("view-search").addEventListener("input", applySearch);

// ---------- タブ切り替え ----------
document.querySelectorAll("[data-vtab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-vtab]").forEach((b) =>
      b.classList.toggle("active", b === btn));
    ["events", "ranking"].forEach((t) => {
      document.getElementById("vtab-" + t).classList.toggle("hidden", t !== btn.dataset.vtab);
    });
  });
});

if (db) loadViewer();
