import { blockedPortals } from "../../lib/jobs/runs";
import type { Run } from "./data";

/** Portales que llevan varias búsquedas sin dejarse leer, con su enlace para mirarlos a mano. */
export default function BlockedPortals({ runs }: { runs: Run[] }) {
  return <>{blockedPortals(runs).map(({ portal, runs: count, reason, link }) => <p className="notice" key={portal}>
    {portal} lleva {count} búsquedas seguidas sin dejarse leer entero ({reason}). Aquí pueden faltar ofertas suyas. {link && <a href={link} target="_blank" rel="noreferrer">Mirarlo en {portal}</a>}
  </p>)}</>;
}
