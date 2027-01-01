"use client";
import { useState, type ReactNode } from "react";
import SignOut from "./sign-out";
import ThemeToggle from "./theme";

export const tabLabels = {
  active: "Mis ofertas", today: "Solicitar hoy", applications: "Candidaturas", unanalyzed: "Sin analizar", archived: "Archivadas", stats: "Estadísticas", learn: "Qué aprender", runs: "Búsquedas", settings: "Configuración",
} as const;
export type Tab = keyof typeof tabLabels;
export const isTab = (value: unknown): value is Tab => typeof value === "string" && Object.hasOwn(tabLabels, value);

/** Marco común. Dentro del panel, `onTab` cambia de pestaña sin recargar; fuera, los enlaces llevan a él. */
export default function Shell({ email, active, onTab, children }: { email: string; active: Tab | "cv" | null; onTab?: (tab: Tab) => void; children: ReactNode }) {
  const name = (key: string) => (active === key ? "nav active" : "nav");
  const [open, setOpen] = useState(false); // Solo se nota en móvil, donde el menú va plegado.
  return <main className="app-shell">
    <aside className="sidebar" data-open={open || undefined} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <a className="logo" href="/"><img src="/icon.svg" alt="" width={30} height={30} /><span>JobFinder</span></a>
      <button className="menu-button" aria-label="Menú" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? "✕" : "☰"}</span></button>
      <nav id="menu" onClick={() => setOpen(false)}>
        {(Object.keys(tabLabels) as Tab[]).map((tab) => onTab
          ? <button className={name(tab)} onClick={() => onTab(tab)} key={tab}>{tabLabels[tab]}</button>
          : <a className={name(tab)} href={`/?tab=${tab}`} key={tab}>{tabLabels[tab]}</a>)}
        <a className={name("cv")} href="/mi-cv">Mi CV</a>
      </nav>
      <div className="userbox"><div className="avatar">{email[0]?.toUpperCase()}</div><div><strong>{email.split("@")[0]}</strong><small>{email}</small></div><ThemeToggle /><SignOut /></div>
    </aside>
    <section className="content">{children}</section>
  </main>;
}
