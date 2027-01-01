"use client";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { countBy, listed, MAX_YEARS, NO_FILTERS, queryJobs, sliderYears, toCsv, type Filters, type Range, type Sort, type View } from "../../lib/jobs/query";
import type { Discard } from "../../lib/jobs/discards";
import { STATUSES, type Job } from "../../lib/jobs/types";
import { day, payText, plural, useOpenOffer, type Application, type Patch } from "./data";
import Detail, { dropLabel } from "./detail";
import YearsFilter from "./years";

type Props = { view: View; jobs: Job[]; range: Range; loading: boolean; checking: boolean; onOpen: (id: string | null) => void; applications: Record<string, Application>; update: (job: Job, patch: Patch) => Promise<boolean>; onInternships: (show: boolean) => void; /** Búsqueda con la que se abre. */ search?: string };
const STEP = 50;

export default function Offers({ view, jobs, range, loading, checking, onOpen, applications, update, onInternships, search = "" }: Props) {
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, search, sort: view === "active" ? "score" : "recent" });
  const [showFilters, setShowFilters] = useState(false); // En móvil los filtros van plegados para que se vean las ofertas.
  const [limit, setLimit] = useState(STEP), [selectedId, setSelectedId] = useOpenOffer();
  const list = useRef<HTMLUListElement>(null), more = useRef<HTMLButtonElement>(null);
  const deferred = useDeferredValue(filters);
  const { years, unknownYears, low } = deferred;
  const pool = useMemo(() => jobs.filter((job) => listed(job, view, range, { years, unknownYears, low })), [jobs, view, range, years, unknownYears, low]);
  const found = useMemo(() => queryJobs(pool, view, deferred, range), [pool, view, deferred, range]);
  // Lo que se está ocultando, o se ocultaría, con cada botón y el resto de filtros puestos.
  const extra = useMemo(() => {
    if (view !== "active") return { low: 0, internships: 0 };
    const count = (low: boolean, internships: boolean) => queryJobs(jobs, view, { ...deferred, low }, { ...range, internships }).length;
    const shown = range.internships !== false;
    return { low: count(true, shown) - count(false, shown), internships: count(low, true) - count(low, false) };
  }, [jobs, view, deferred, range, low]);
  // La lista está vacía y con toda la experiencia no lo estaría: hay que decir dónde se cambia.
  const byYears = useMemo(() => view === "active" && !found.length && queryJobs(jobs, view, { ...deferred, years: [0, MAX_YEARS], unknownYears: true }, range).length > 0, [jobs, view, found, deferred, range]);
  const modes = useMemo(() => countBy(pool, (job) => job.mode), [pool]), sources = useMemo(() => countBy(pool, (job) => job.source), [pool]);
  const selected = selectedId ? jobs.find((job) => job.id === selectedId) : undefined;
  const set = (patch: Partial<Filters>) => { setFilters((current) => ({ ...current, ...patch })); setLimit(STEP); list.current?.scrollTo(0, 0); };
  const filtered = Object.keys(NO_FILTERS).some((key) => key !== "sort" && key !== "low" && filters[key as keyof Filters] !== NO_FILTERS[key as keyof Filters]);

  useEffect(() => onOpen(selectedId), [selectedId, onOpen]);
  useEffect(() => { if (selectedId) window.scrollTo(0, 0); }, [selectedId]); // En móvil se desplaza la página: la oferta se lee desde arriba.

  useEffect(() => {
    if (!more.current) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setLimit((value) => value + STEP), { rootMargin: "400px" });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [found, limit]);

  // Al cerrar una oferta, con «Volver» o con el botón atrás, se vuelve a su sitio en la lista.
  const last = useRef<string | null>(null);
  useEffect(() => {
    const id = last.current; last.current = selectedId;
    if (id && !selectedId) setTimeout(() => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus());
  }, [selectedId]);

  function move(event: React.KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const next = found[found.findIndex((job) => job.id === selectedId) + step];
    if (!next) return;
    event.preventDefault(); setSelectedId(next.id);
    list.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus();
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([toCsv(found)], { type: "text/csv;charset=utf-8" }));
    link.download = "ofertas.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const clear = () => set({ ...NO_FILTERS, sort: filters.sort, low: filters.low });
  async function archive(job: Job, reason?: Discard) {
    const index = found.findIndex((item) => item.id === job.id);
    setSelectedId(found[index + 1]?.id ?? found[index - 1]?.id ?? null);
    if (!(await update(job, { archived: !job.archived, reason }))) setSelectedId(job.id);
  }

  const aside = found.length ? "link-button aside" : "link-button";

  return <div className={selected ? "offers has-selection" : "offers"}>
    <div className="filters" role="search" data-open={showFilters || undefined}>
      <input type="search" aria-label="Buscar" placeholder="Puesto, empresa, ciudad o tecnología" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
      <button className="button secondary filters-toggle" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>{showFilters ? "Ocultar filtros" : filtered ? "Filtros (hay puestos)" : "Filtros"}</button>
      <Choice label="Modalidad" value={filters.mode} onChange={(mode) => set({ mode })} options={[["", "Toda modalidad"], ...modes.map(({ name, count }): Option => [name, `${name} (${count})`])]} />
      <Choice label="Fuente" value={filters.source} onChange={(source) => set({ source })} options={[["", "Todas las fuentes"], ...sources.map(({ name, count }): Option => [name, `${name} (${count})`])]} />
      {view !== "unanalyzed" && <Choice label="Encaje mínimo" value={String(filters.minScore)} onChange={(value) => set({ minScore: Number(value) })} options={[["0", "Cualquier encaje"], ...[50, 70, 85].map((n): Option => [String(n), `Encaje desde ${n} %`])]} />}
      <Choice label="Salario mínimo" value={String(filters.minSalary)} onChange={(value) => set({ minSalary: Number(value) })} options={[["0", "Cualquier salario"], ...[20, 25, 30, 40, 50, 60].map((n): Option => [String(n * 1000), `Desde ${n}.000 €`])]} />
      {view === "active" && <Choice label="Estado" value={filters.status} onChange={(status) => set({ status })} options={[["", "Todos los estados"], ...STATUSES.map((name): Option => [name, name])]} />}
      {view === "active" && <YearsFilter value={filters.years ?? sliderYears(range)} unknown={filters.unknownYears} changed={filters.years !== null || !filters.unknownYears} onChange={(years) => set({ years })} onUnknown={(unknownYears) => set({ unknownYears })} />}
    </div>
    <div className="list-head">
      <span aria-live="polite">{loading && !pool.length ? "Cargando ofertas…" : plural(found.length, "oferta", "ofertas")}</span>
      {checking && view === "active" && <small className="muted">Comprobando si siguen abiertas…</small>}
      {filtered && <button className="link-button" onClick={clear}>Quitar filtros</button>}
      {extra.low > 0 && <button className={aside} onClick={() => set({ low: !filters.low })}>{filters.low ? "Ocultar" : "Ver también"} las de encaje bajo ({extra.low.toLocaleString("es-ES")})</button>}
      {extra.internships > 0 && <button className={aside} onClick={() => onInternships(range.internships === false)}>{range.internships === false ? "Ver también" : "Ocultar"} prácticas ({extra.internships.toLocaleString("es-ES")})</button>}
      <Choice label="Ordenar" value={filters.sort} onChange={(sort) => set({ sort: sort as Sort })} options={[...(view === "unanalyzed" ? [] : [["score", "Mejor encaje"] as Option]), ["recent", "Más recientes"], ["salary", "Mayor salario"]]} />
      <button className={aside} onClick={download} disabled={!found.length}>Descargar CSV</button>
    </div>
    <div className="split">
      <ul className="offer-list" ref={list} onKeyDown={move}>
        {found.slice(0, limit).map((job) => <li key={job.id}><button data-id={job.id} className="offer" aria-current={job.id === selectedId || undefined} onClick={() => setSelectedId(job.id)}>
          <Score value={job.score} />
          <span className="offer-main"><strong>{job.title}</strong><span>{job.company || "Empresa sin indicar"}</span>
            <small>{[job.location, job.location.toLowerCase().includes(job.mode.toLowerCase()) ? "" : job.mode].filter(Boolean).join(", ") || "Sin ubicación"}</small>{job.archived && job.archiveReason && <small>{job.archiveReason}</small>}{job.drop && <small>{dropLabel(job.drop)}</small>}</span>
          <span className="offer-side">{payText(job) && <b>{payText(job)}</b>}<small>{job.createdAt && day(job.createdAt)}</small>{job.closed && <span className="pill">Cerrada</span>}{job.status !== "Nuevo" && <span className="pill">{job.status}</span>}</span>
        </button></li>)}
        {found.length > limit && <li><button ref={more} className="link-button more" onClick={() => setLimit(limit + STEP)}>Mostrar más</button></li>}
        {!found.length && !loading && <li className="empty-list">{byYears ? <>Ninguna oferta entra en la experiencia elegida. Amplíala con el control «Experiencia»{unknownYears ? "" : " o incluye las que no lo dicen"}. {filtered && <button className="link-button" onClick={clear}>Quitar filtros</button>}</> : extra.low > 0 && !filters.low ? "Las que hay encajan poco contigo. Puedes verlas con el botón «Ver también las de encaje bajo»." : filtered ? <>Ninguna oferta cumple estos filtros. <button className="link-button" onClick={clear}>Quitar filtros</button></> : view === "unanalyzed" ? "No queda ninguna oferta por analizar." : view === "archived" ? "No tienes ofertas archivadas." : "No hay ofertas disponibles ahora mismo. Lanza una búsqueda desde Búsquedas, o baja el salario mínimo en Configuración."}</li>}
      </ul>
      <div className="detail">{selected
        ? <Detail key={selected.id} job={selected} application={applications[selected.id]} onClose={() => setSelectedId(null)} onUpdate={(patch) => update(selected, patch)} onArchive={(reason) => archive(selected, reason)} />
        : <p className="detail-empty">Elige una oferta para leerla aquí. Con las flechas ↑ y ↓ pasas de una a otra.</p>}</div>
    </div>
  </div>;
}

type Option = [string, string];
export function Choice({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return <select aria-label={label} value={value} data-active={value !== options[0]?.[0] || undefined} onChange={(e) => onChange(e.target.value)}>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>;
}

export function Score({ value }: { value: number | null }) {
  return <span className="score" title={value === null ? "Sin analizar" : `Encaje del ${value} %`}><b>{value ?? "–"}</b><span className="meter" aria-hidden="true"><i style={{ width: `${value ?? 0}%` }} /></span></span>;
}
