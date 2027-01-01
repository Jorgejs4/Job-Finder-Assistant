"use client";
import { useState } from "react";
import { api, json } from "../../lib/api";
import type { RepoProposal } from "../../lib/cv/repos";
import { TextField } from "../fields";

/** Propone repositorios públicos; cada uno entra en el CV solo si se pulsa «Añadir». */
export default function GithubRepos({ initialUser, full, onAdd }: { initialUser: string; full: boolean; onAdd: (repo: RepoProposal) => void }) {
  const [username, setUsername] = useState(initialUser);
  const [repos, setRepos] = useState<RepoProposal[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    setBusy(true); setError("");
    try {
      const result = await api<{ username: string; repos: RepoProposal[] }>("/api/base-cv/github", json("POST", { username }));
      setUsername(result.username); setRepos(result.repos);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return <div className="cv-item">
    <TextField label="Usuario o enlace de GitHub (si ya está en tu CV, déjalo vacío)" value={username} onChange={setUsername} />
    <button type="button" className="button secondary" disabled={busy} onClick={search}>{busy ? "Leyendo tus repos…" : "Buscar repos públicos"}</button>
    {error && <p className="error" role="alert">{error}</p>}
    {repos && <p className="muted" role="status">{repos.length ? "Añade solo los que quieras enseñar. Cada CV usará como mucho 3, los que encajen con la oferta." : "No hay repos nuevos con información suficiente."}</p>}
    {repos?.map((r) => <div className="cv-item" key={r.id}>
      <p><strong>{r.name}</strong> · <a href={r.url} target="_blank" rel="noreferrer">ver en GitHub</a></p><p>{r.description}</p>
      <button type="button" className="button secondary" disabled={full} onClick={() => { onAdd(r); setRepos(repos.filter((x) => x.id !== r.id)); }}>Añadir al CV</button>
    </div>)}
  </div>;
}
