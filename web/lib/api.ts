export class ApiError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

/** Llama a la API y convierte cualquier fallo en un mensaje que se puede mostrar. */
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("No hay conexión. Comprueba tu red e inténtalo de nuevo.", "network");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error || "Algo ha fallado. Inténtalo de nuevo.", body?.code || "unexpected");
  return body as T;
}

export const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
