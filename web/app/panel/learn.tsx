"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { LearningPlan, Skill } from "../../lib/jobs/learn";
import { plural } from "./data";

type Data = LearningPlan & { hasCv: boolean };
type Open = (search: string) => void;

export default function Learn({ onOffers }: { onOffers: Open }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    api<Data>("/api/learn", { signal: controller.signal }).then(setData).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <p className="error" role="alert">{error} <button className="link-button" onClick={() => setAttempt(attempt + 1)}>Reintentar</button></p>;
  if (!data) return <div className="placeholder" role="status">Revisando tus ofertas…</div>;
  if (!data.hasCv) return <div className="placeholder">Confirma tu CV en <a href="/mi-cv">Mi CV</a> y te diremos qué aprender.</div>;
  if (!data.learn.length && !data.prove.length) return <div className="placeholder">Aún no hay datos suficientes. Vuelve cuando haya más ofertas analizadas que casi encajen.</div>;
  return <>
    <Skills title="Lo que te falta" intro={`Sale de ${plural(data.offers, "oferta que casi encaja", "ofertas que casi encajan")}.`} rows={data.learn} onOffers={onOffers} />
    <Skills title="Lo que tienes que demostrar" intro="Está en tu CV, pero no cuentas dónde lo has usado. Si es verdad, añade en Mi CV un proyecto o trabajo donde lo uses." rows={data.prove} onOffers={onOffers} />
  </>;
}

/** Barras como las de estadísticas: el nombre lleva a sus ofertas. */
function Skills({ title, intro, rows, onOffers }: { title: string; intro: string; rows: Skill[]; onOffers: Open }) {
  const max = Math.max(...rows.map((row) => row.count), 1);
  if (!rows.length) return null;
  return <section className="cv-panel"><h2>{title}</h2><p className="muted">{intro}</p><ul className="bars">{rows.map((row) => {
    const note = [row.essential > 0 && `Imprescindible en ${row.essential}`, row.only > 0 && `es lo único que te falta en ${row.only}`].filter(Boolean).join(" · ");
    return <li key={row.name} title={`Por ejemplo: ${row.examples.map((job) => `${job.title}${job.company && ` (${job.company})`}`).join(", ")}`}>
      <span className="bar-name"><button className="link-button" onClick={() => onOffers(row.name)}>{row.name}</button>{note && <small>{note}</small>}</span>
      <span className="bar-track"><i style={{ width: `${(row.count / max) * 100}%` }} /></span><b>{row.count.toLocaleString("es-ES")}</b></li>;
  })}</ul></section>;
}
