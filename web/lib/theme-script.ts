/** Se ejecuta antes de pintar la página, para que no destelle en claro. Sin elección guardada, sigue al dispositivo. */
export const themeScript = `(() => {
  const root = document.documentElement, night = matchMedia("(prefers-color-scheme: dark)");
  const saved = () => { try { return localStorage.getItem("theme"); } catch { return null; } };
  const apply = () => { const theme = saved(); root.dataset.theme = theme === "dark" || theme === "light" ? theme : night.matches ? "dark" : "light"; };
  apply();
  night.addEventListener("change", apply);
  addEventListener("storage", apply);
})()`;
