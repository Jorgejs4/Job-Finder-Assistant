/** Errores con un mensaje apto para mostrar al usuario. Nunca incluyen claves ni textos personales. */
export class StudioError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = new.target.name;
  }
}
export class InvalidAiResponse extends StudioError {
  constructor() { super("Gemini devolvió una respuesta no válida. Inténtalo de nuevo.", 502, "invalid_ai_response"); }
}
export class QuotaExhausted extends StudioError {
  constructor() { super("Se ha agotado la cuota de Gemini. Inténtalo más tarde.", 429, "quota_exhausted"); }
}
export class AiUnavailable extends StudioError {
  constructor(message = "No se pudo contactar con Gemini. Inténtalo de nuevo.") { super(message, 503, "ai_unavailable"); }
}
export class UnreadableCv extends StudioError {
  constructor() { super("No se pudo leer texto en el archivo. Prueba con otro o rellena tu CV a mano.", 422, "unreadable_cv"); }
}
