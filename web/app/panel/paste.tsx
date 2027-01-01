"use client";
import { useState } from "react";
import { api, json } from "../../lib/api";
import { applyLink } from "./detail";

/** Pegar una oferta encontrada fuera: al guardarla se abre la pantalla que crea su CV y su carta. */
export default function PasteOffer({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const { id } = await api<{ id: string }>("/api/jobs", json("POST", Object.fromEntries(new FormData(event.currentTarget))));
      window.location.assign(applyLink(id));
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <form className="cv-panel settings-form" onSubmit={save} aria-label="Pegar una oferta">
    <h2>Pegar una oferta</h2>
    <label className="field"><span>Puesto</span><input name="title" required maxLength={200} autoFocus /></label>
    <div className="field-row">
      <label className="field"><span>Empresa (opcional)</span><input name="company" maxLength={200} /></label>
      <label className="field"><span>Lugar (opcional)</span><input name="location" maxLength={200} placeholder="Sevilla, remoto…" /></label>
      <label className="field"><span>Enlace (opcional)</span><input name="link" type="url" maxLength={2000} placeholder="https://" /></label>
    </div>
    <label className="field"><span>Descripción completa de la oferta</span><textarea name="description" required minLength={200} maxLength={20000} style={{ minHeight: 160 }} /></label>
    <p className="muted">Se crean ahora el CV y la carta. La nota tarda unos minutos y sale en «Mis ofertas».</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="button primary" disabled={busy}>{busy ? "Guardando…" : "Guardar oferta"}</button><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancelar</button></div>
  </form>;
}
