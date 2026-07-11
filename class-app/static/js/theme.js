// مدیریت تم روشن/تاریک - در تمام صفحات مشترک است
(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("class_theme") || "light";
  root.setAttribute("data-theme", saved);

  function updateIcon() {
    const btn = document.getElementById("themeToggleBtn");
    if (!btn) return;
    const theme = root.getAttribute("data-theme");
    btn.innerHTML =
      theme === "dark"
        ? '<span>☀️</span><span class="theme-label">روشن</span>'
        : '<span>🌙</span><span class="theme-label">تاریک</span>';
  }

  window.toggleTheme = function () {
    const current = root.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    localStorage.setItem("class_theme", next);
    updateIcon();
  };

  document.addEventListener("DOMContentLoaded", updateIcon);
})();
