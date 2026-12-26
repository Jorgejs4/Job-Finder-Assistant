"use client";

function toggle() {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("theme", theme); } catch { /* Sin almacenamiento, dura hasta recargar. */ }
}

export default function ThemeToggle() {
  return <button className="button secondary theme-toggle" onClick={toggle}>
    <span className="to-dark"><span aria-hidden="true">☾</span> <span className="theme-name">Modo noche</span></span>
    <span className="to-light"><span aria-hidden="true">☀</span> <span className="theme-name">Modo día</span></span>
  </button>;
}
