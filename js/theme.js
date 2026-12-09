// ============================================================
// テーマ切り替え（ライト／ダーク）
// ------------------------------------------------------------
// 初期値は <head> のインラインスクリプトが localStorage から
// 読み取って <html data-theme> に設定済み。未設定の場合は
// OS の prefers-color-scheme に従う。切り替え結果は
// localStorage の "lt-theme" に保存され、全ページ共通。
// ============================================================
(function () {
  const btn = document.getElementById("theme-toggle");
  if (!btn) return;
  const icon = btn.querySelector(".material-symbols-rounded");

  function effectiveTheme() {
    const t = document.documentElement.dataset.theme;
    if (t === "dark" || t === "light") return t;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function render() {
    // いまダークなら「ライトへ」の太陽、いまライトなら「ダークへ」の月を表示
    icon.textContent = effectiveTheme() === "dark" ? "light_mode" : "dark_mode";
  }
  btn.addEventListener("click", () => {
    const next = effectiveTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("lt-theme", next); } catch (e) { /* 保存できなくても切り替えは有効 */ }
    render();
  });
  render();
})();
