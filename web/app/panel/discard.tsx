"use client";
import { useState } from "react";
import { DISCARDS, type Discard } from "../../lib/jobs/discards";

/** Descarta una oferta. El motivo hace que bajen las parecidas; sin él solo se archiva. */
export default function DiscardButton({ onDiscard }: { onDiscard: (reason?: Discard) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className="button secondary" onClick={() => setOpen(true)}>Descartar</button>;
  return <div className="discard" role="group" aria-label="Motivo para descartarla"><span>¿Por qué? Las parecidas bajarán puestos.</span>
    <div className="actions">{(Object.keys(DISCARDS) as Discard[]).map((reason, i) => <button className="button secondary" key={reason} autoFocus={!i} onClick={() => onDiscard(reason)}>{DISCARDS[reason]}</button>)}
      <button className="button secondary" onClick={() => onDiscard()}>Otro motivo</button><button className="link-button" onClick={() => setOpen(false)}>Cancelar</button></div></div>;
}
