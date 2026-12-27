"use client";
import { MAX_YEARS, yearsLabel } from "../../lib/jobs/query";

type Props = { value: [number, number]; unknown: boolean; changed: boolean; onChange: (value: [number, number]) => void; onUnknown: (unknown: boolean) => void };
// El ancho del tirador coincide con el de panel.css; el tramo marcado va del centro de un tirador al del otro.
const THUMB = 28;
const said = (years: number) => (years === MAX_YEARS ? `${MAX_YEARS} años o más` : years === 1 ? "1 año" : `${years} años`);

/** Rango con dos controles nativos superpuestos. Sus recorridos van desplazados un tirador, así que se pueden coger los dos aunque marquen lo mismo. */
export default function YearsFilter({ value: [min, max], unknown, changed, onChange, onUnknown }: Props) {
  return <div className="years" data-active={changed || undefined}>
    <div className="years-slider">
      <span>Experiencia: {yearsLabel([min, max])}</span>
      <div className="range">
        <i style={{ left: `calc(${THUMB / 2}px + ${min / MAX_YEARS} * (100% - ${2 * THUMB}px))`, width: `calc(${THUMB}px + ${(max - min) / MAX_YEARS} * (100% - ${2 * THUMB}px))` }} />
        <input type="range" min={0} max={MAX_YEARS} value={min} aria-label="Años mínimos" aria-valuetext={said(min)} onChange={(e) => onChange([Math.min(Number(e.target.value), max), max])} />
        <input type="range" min={0} max={MAX_YEARS} value={max} aria-label="Años máximos" aria-valuetext={said(max)} onChange={(e) => onChange([min, Math.max(Number(e.target.value), min)])} />
      </div>
    </div>
    <label><input type="checkbox" checked={unknown} onChange={(e) => onUnknown(e.target.checked)} /> Incluir las que no lo dicen</label>
  </div>;
}
