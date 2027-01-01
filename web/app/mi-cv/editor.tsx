"use client";
import { useEffect, useState } from "react";
import { api, json } from "../../lib/api";
import { reviewCv } from "../../lib/cv/review";
import type { BaseRow } from "../../lib/cv/repository";
import type { BaseCv, Claim } from "../../lib/cv/types";
import { TextArea, TextField } from "../fields";
import Shell from "../shell";
import GithubRepos from "./repos";

type Loaded = { confirmed: BaseRow | null; draft: BaseRow | null; hasStoredCv: boolean };
const EMPTY: BaseCv = { name: "", contact: "", summary: "", experience: [], education: [], skills: [], projects: [] };
const newId = () => crypto.randomUUID();
const lines = (value: string) => value.split("\n");
const items = (value: string) => value.split(",").map((v) => v.trim()).filter(Boolean);

/** Limpia las líneas vacías que se toleran mientras se escribe. */
const tidy = (cv: BaseCv): BaseCv => ({
  ...cv, experience: cv.experience.map((e) => ({ ...e, bullets: e.bullets.map((b) => b.trim()).filter(Boolean) })),
});

const TECH_GROUP = "Otras tecnologías";
const addSkill = (skills: BaseCv["skills"], name: string) => skills.some((g) => g.category === TECH_GROUP)
  ? skills.map((g) => (g.category === TECH_GROUP ? { ...g, items: [...g.items, name] } : g))
  : [...skills, { category: TECH_GROUP, items: [name] }];

export default function BaseCvEditor({ email }: { email: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [cv, setCv] = useState<BaseCv | null>(null);
  const [dirty, setDirty] = useState(false);
  const [warnings, setWarnings] = useState<Claim[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [photoKey, setPhotoKey] = useState(0);

  const show = (data: Loaded) => {
    setLoaded(data);
    setCv((data.draft ?? data.confirmed)?.content ?? null);
    setDirty(false);
  };
  const run = async (task: string, action: () => Promise<void>) => {
    setBusy(task); setError(""); setNotice("");
    try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  const reload = async () => show(await api<Loaded>("/api/base-cv"));
  useEffect(() => { void run("load", reload); }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (patch: Partial<BaseCv>) => { setCv((value) => ({ ...(value ?? EMPTY), ...patch })); setDirty(true); };
  const change = <K extends "experience" | "education" | "projects">(key: K, id: string, patch: Partial<BaseCv[K][number]>) =>
    edit({ [key]: cv![key].map((item) => (item.id === id ? { ...item, ...patch } : item)) } as Partial<BaseCv>);
  const remove = (key: "experience" | "education" | "projects", id: string) =>
    edit({ [key]: (cv![key] as { id: string }[]).filter((item) => item.id !== id) } as Partial<BaseCv>);

  const importFile = (file?: File) => run("import", async () => {
    if (dirty && !confirm("Tienes cambios sin guardar. ¿Reemplazarlos por el CV nuevo?")) return;
    const body = new FormData();
    if (file) body.append("file", file);
    const result = await api<{ warnings: Claim[] }>("/api/base-cv", file ? { method: "POST", body } : { method: "POST" });
    await reload();
    setWarnings(result.warnings);
    setNotice("CV leído. Revisa los datos y confírmalo.");
  });
  const save = async () => { await api("/api/base-cv", json("PUT", tidy(cv!))); };
  const confirmCv = () => run("confirm", async () => {
    if (dirty) await save();
    await api("/api/base-cv/confirm", { method: "POST" });
    await reload();
    setWarnings([]);
    setNotice("CV confirmado. Ya puedes crear CVs para tus ofertas.");
  });
  const changePhoto = (file: File | null) => run("photo", async () => {
    const body = new FormData();
    if (file) body.append("file", file);
    await api("/api/base-cv/photo", file ? { method: "POST", body } : { method: "DELETE" });
    // Solo cambia la foto: no se tocan los textos que se estén editando.
    setLoaded(await api<Loaded>("/api/base-cv"));
    setPhotoKey((k) => k + 1);
  });

  const row = loaded?.draft ?? loaded?.confirmed;
  const pending = dirty || !!loaded?.draft;
  const filePicker = (label: string, primary: boolean) => <label className={`button ${primary ? "primary" : "secondary"} file-button`} aria-disabled={!!busy}>
    {busy === "import" ? "Leyendo tu CV…" : label}
    <input type="file" accept=".pdf,.docx,.txt" disabled={!!busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importFile(file); }} />
  </label>;

  return <Shell email={email} active="cv">
    <header className="topbar"><div><p className="eyebrow">JOBFINDER</p><h1>Mi CV</h1></div>
      {cv && <div className="actions">{filePicker("Subir otro CV", false)}
        <button className="button secondary" disabled={!dirty || !!busy} onClick={() => run("save", async () => { await save(); await reload(); setNotice("Borrador guardado."); })}>Guardar borrador</button>
        <button className="button primary" disabled={!pending || !!busy} onClick={confirmCv}>{busy === "confirm" ? "Confirmando…" : "Confirmar CV"}</button>
      </div>}
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {!loaded && busy === "load" && <div className="placeholder">Cargando tu CV…</div>}
    {loaded && !cv && <div className="placeholder"><h2>Empieza por tu CV</h2>
      <p>Será la única fuente de datos: los CVs que crees nunca añadirán nada que no esté aquí.</p>
      <div className="actions center-actions">
        {loaded.hasStoredCv && <button className="button primary" disabled={!!busy} onClick={() => importFile()}>{busy === "import" ? "Leyendo tu CV…" : "Usar el CV que ya subí"}</button>}
        {filePicker("Subir CV", !loaded.hasStoredCv)}
        <button className="button secondary" disabled={!!busy} onClick={() => edit(EMPTY)}>Escribirlo a mano</button>
      </div><p className="muted">PDF, DOCX o TXT, hasta 4 MB</p></div>}
    {warnings.length > 0 && <div className="warning-box" role="status"><strong>Comprueba estas cifras: no aparecen igual en tu archivo</strong><ul>{warnings.map((w, i) => <li key={i}><b>{w.value}</b> · …{w.excerpt}…</li>)}</ul></div>}
    {cv && <>
      {pending && loaded?.confirmed && <p className="notice">Tienes cambios sin confirmar. Hasta que confirmes, se usa tu CV anterior.</p>}
      <Review tips={reviewCv(cv)} />
      <fieldset className="cv-form" disabled={!!busy}>
        <section className="cv-panel"><h2>Datos personales</h2>
          <div className="photo-row">
            {row?.photo_path ? <img key={photoKey} src={`/api/base-cv/photo?v=${photoKey}`} alt="Tu foto" /> : <div className="avatar">{cv.name[0]?.toUpperCase() || "?"}</div>}
            <label className="button secondary file-button">{row?.photo_path ? "Cambiar foto" : "Añadir foto"}<input type="file" accept="image/png,image/jpeg" disabled={!row || !!busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void changePhoto(file); }} /></label>
            {row?.photo_path && <button type="button" className="link-button" onClick={() => changePhoto(null)}>Quitar</button>}
            {!row && <span className="muted">Guarda el borrador para añadir una foto.</span>}
          </div>
          <TextField label="Nombre" value={cv.name} onChange={(name) => edit({ name })} />
          <TextField label="Contacto" value={cv.contact} onChange={(contact) => edit({ contact })} />
          <TextArea label="Resumen" value={cv.summary} onChange={(summary) => edit({ summary })} />
        </section>
        <section className="cv-panel"><h2>Experiencia</h2>{cv.experience.map((e) => <div className="cv-item" key={e.id}>
          <div className="field-row"><TextField label="Puesto" value={e.role} onChange={(role) => change("experience", e.id, { role })} /><TextField label="Empresa" value={e.company} onChange={(company) => change("experience", e.id, { company })} /><TextField label="Fechas" value={e.period} onChange={(period) => change("experience", e.id, { period })} /></div>
          <TextArea label="Tareas y logros (uno por línea)" value={e.bullets.join("\n")} onChange={(v) => change("experience", e.id, { bullets: lines(v) })} />
          <button type="button" className="link-button" onClick={() => remove("experience", e.id)}>Quitar experiencia</button></div>)}
          <button type="button" className="button secondary" onClick={() => edit({ experience: [...cv.experience, { id: newId(), role: "", company: "", period: "", bullets: [] }] })}>Añadir experiencia</button></section>
        <section className="cv-panel"><h2>Habilidades</h2>{cv.skills.map((g, i) => <SkillRow key={i} category={g.category} skills={g.items}
          onChange={(category, value) => edit({ skills: cv.skills.map((s, j) => (j === i ? { category, items: items(value) } : s)) })}
          onRemove={() => edit({ skills: cv.skills.filter((_, j) => j !== i) })} />)}
          <button type="button" className="button secondary" onClick={() => edit({ skills: [...cv.skills, { category: "", items: [] }] })}>Añadir grupo</button></section>
        <section className="cv-panel"><h2>Proyectos</h2>{cv.projects.map((p) => <div className="cv-item" key={p.id}>
          <TextField label="Nombre" value={p.name} onChange={(name) => change("projects", p.id, { name })} /><TextArea label="Descripción" value={p.description} onChange={(description) => change("projects", p.id, { description })} />
          <button type="button" className="link-button" onClick={() => remove("projects", p.id)}>Quitar proyecto</button></div>)}
          <button type="button" className="button secondary" onClick={() => edit({ projects: [...cv.projects, { id: newId(), name: "", description: "" }] })}>Añadir proyecto</button>
          <GithubRepos cv={cv} onAdd={({ id, name, description }) => edit({ projects: [...cv.projects, { id, name, description }] })} onAddTech={(name) => edit({ skills: addSkill(cv.skills, name) })} /></section>
        <section className="cv-panel"><h2>Formación</h2>{cv.education.map((e) => <div className="cv-item" key={e.id}>
          <div className="field-row"><TextField label="Título" value={e.degree} onChange={(degree) => change("education", e.id, { degree })} /><TextField label="Centro" value={e.institution} onChange={(institution) => change("education", e.id, { institution })} /><TextField label="Año" value={e.year} onChange={(year) => change("education", e.id, { year })} /></div>
          <button type="button" className="link-button" onClick={() => remove("education", e.id)}>Quitar formación</button></div>)}
          <button type="button" className="button secondary" onClick={() => edit({ education: [...cv.education, { id: newId(), degree: "", institution: "", year: "" }] })}>Añadir formación</button></section>
      </fieldset></>}
  </Shell>;
}

/** Se recalcula mientras escribes. */
const Review = ({ tips }: { tips: string[] }) => <details className="cv-panel"><summary>Revisión del CV: {tips.length ? `${tips.length} ${tips.length === 1 ? "cosa" : "cosas"} que mejorar` : "nada que señalar"}</summary>
  {tips.length ? <ul>{tips.map((tip) => <li key={tip}>{tip}</li>)}</ul> : <p className="muted">Tiene lo básico que se revisa. Léelo antes de confirmarlo.</p>}</details>;

/** Guarda el texto tal como se escribe para no perder la coma mientras se añade otra habilidad. */
function SkillRow({ category, skills, onChange, onRemove }: { category: string; skills: string[]; onChange: (category: string, value: string) => void; onRemove: () => void }) {
  const [text, setText] = useState(skills.join(", "));
  useEffect(() => { if (items(text).join() !== skills.join()) setText(skills.join(", ")); }, [skills]);
  return <div className="cv-item"><TextField label="Categoría" value={category} onChange={(v) => onChange(v, text)} />
    <TextArea label="Habilidades (separadas por comas)" value={text} onChange={(v) => { setText(v); onChange(category, v); }} />
    <button type="button" className="link-button" onClick={onRemove}>Quitar grupo</button></div>;
}
