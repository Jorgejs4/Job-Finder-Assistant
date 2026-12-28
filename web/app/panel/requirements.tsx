import { groupRequirements, type Requirement } from "../../lib/jobs/requirements";

/** Resumen en una frase: lo que decide si merece la pena solicitarla. */
export function requirementsSummary(items: Requirement[]): string {
  if (!items.length) return "La oferta no detalla requisitos.";
  const { met, missing } = groupRequirements(items);
  return `Tu CV demuestra ${met.length} de ${items.length}. ${missing.length ? `Imprescindible que te falta: ${missing.map((item) => item.text).join("; ")}.` : "No falta nada imprescindible."}`;
}

export default function Requirements({ items }: { items: Requirement[] }) {
  const { met, missing, optional } = groupRequirements(items);
  return <>
    <Group title="Te falta y es imprescindible" items={missing} />
    <Group title="Te falta, pero solo se valora" items={optional} />
    <Group title="Lo cumples" items={met} />
    {items.length > 0 && <p className="muted">Lo ha comparado la IA con tu CV. Si te falta algo que sí tienes, añádelo en <a href="/mi-cv">Mi CV</a>.</p>}
  </>;
}

const Group = ({ title, items }: { title: string; items: Requirement[] }) => (items.length ? <><h4>{title}</h4><ul className="requirements">{items.map((item, i) => <li key={i}>{item.text}{item.met && !item.essential && " (se valora)"}{item.evidence && <small>En tu CV: «{item.evidence}»{item.missing && `. Falta: ${item.missing}`}</small>}</li>)}</ul></> : null);
