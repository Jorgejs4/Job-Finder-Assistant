/**
 * Se ejecuta antes de pintar la página, para que no destelle en claro. Sin elección guardada, sigue al dispositivo.
 * Si un traductor o una extensión cambia la página antes de que arranque React, React la rehace y borra la marca
 * del tema: el observador la repone.
 */
export const themeScript = `(() => {
  const root = document.documentElement, night = matchMedia("(prefers-color-scheme: dark)");
  const saved = () => { try { return localStorage.getItem("theme"); } catch { return null; } };
  const apply = () => { const theme = saved(); root.dataset.theme = theme === "dark" || theme === "light" ? theme : night.matches ? "dark" : "light"; };
  apply();
  let last = root.dataset.theme;
  new MutationObserver(() => { if (root.dataset.theme) last = root.dataset.theme; else root.dataset.theme = last; }).observe(root, { attributeFilter: ["data-theme"] });
  night.addEventListener("change", apply);
  addEventListener("storage", apply);
})()`;
