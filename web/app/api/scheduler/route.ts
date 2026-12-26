import { handleSchedule } from "@vercel/schedules";
import { launchWorkflow } from "../../../lib/github";

/**
 * El reloj de GitHub Actions se salta horas enteras; el de Vercel no. Esta función no tiene dirección pública:
 * solo la llama Vercel (ver vercel.json). El programador reserva cada búsqueda, así que repetir el aviso no la duplica.
 */
export const POST = handleSchedule(async () => {
  const response = await launchWorkflow("tenant-scheduler.yml");
  if (!response?.ok) throw new Error(`GitHub no ha lanzado el programador (${response?.status ?? "sin conexión"}).`);
});
