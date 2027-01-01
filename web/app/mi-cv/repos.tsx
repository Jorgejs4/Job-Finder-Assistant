"use client";
import { useState } from "react";
import { api, json } from "../../lib/api";
import type { RepoProposal, RepoTech } from "../../lib/cv/repos";
import { inCv, type BaseCv } from "../../lib/cv/types";
import { TextField } from "../fields";

/** Propone repositorios públicos; cada uno entra en el CV solo si se pulsa «Añadir». */
export default function GithubRepos({ cv, onAdd, onAddTech }: { cv: BaseCv; onAdd: (repo: RepoProposal) => void; onAddTech: (name: string) => void }) {
  const [username, setUsername] = useState("");
  const [tech, setTech] = useState<RepoTech[]>([]);
  const [repos, setRepos] = useState<RepoProposal[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    setBusy(true); setError("");
    try {
      const result = await api<{ username: string; repos: RepoProposal[]; tech: RepoTech[] }>("/api/base-cv/github", json("POST", { username }));
      setUsername(result.username); setRepos(result.repos); setTech(result.tech);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  // Se preguntan las de los repositorios que ya están en el CV y aún no figuran en las habilidades.
  const owned = new Set(cv.skills.flatMap((g) => g.items.map((item) => item.toLowerCase())));
  const pending = tech.filter((t) => !owned.has(t.name.toLowerCase()) && t.repos.some((r) => inCv(cv.projects, r)));

  return <div className="cv-item github-repos">
    <TextField label="Usuario o enlace de GitHub (si ya está en tu CV, déjalo vacío)" value={username} onChange={setUsername} />
    <button type="button" className="button secondary" disabled={busy} onClick={search}>{busy ? "Leyendo tus repos…" : "Buscar repos públicos"}</button>
    {error && <p className="error" role="alert">{error}</p>}
    {repos && <p className="muted" role="status">{repos.length ? "Añade solo los que quieras enseñar. Cada CV usará como mucho 3, los que encajen con la oferta." : "No hay repos nuevos con información suficiente."}</p>}
    {repos?.map((r) => <div className="cv-item" key={r.id}>
      <p><strong>{r.name}</strong> <a className="link-button" href={r.url} target="_blank" rel="noreferrer">ver en GitHub</a></p><p>{r.description}</p>
      <button type="button" className="button secondary" disabled={cv.projects.length >= 30} onClick={() => { onAdd(r); setRepos(repos.filter((x) => x.id !== r.id)); }}>Añadir al CV</button>
    </div>)}
    {pending.length > 0 && <div className="cv-item" role="group" aria-label="Tecnologías de tus repos">
      <p>Tus repos del CV usan estas tecnologías. ¿Quieres añadir alguna a tus habilidades? Pulsa solo las que domines.</p>
      <div className="actions">{pending.map((t) => <button type="button" key={t.name} className="button secondary" title={`En ${t.repos.join(", ")}`} onClick={() => onAddTech(t.name)}>+ {t.name}</button>)}</div>
    </div>}
  </div>;
}
