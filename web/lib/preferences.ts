type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Combina preferencias sin perder claves que esta pantalla no conoce. */
export function mergePreferences(current: unknown, patch: unknown): Json {
  const result: Json = isObject(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(isObject(patch) ? patch : {})) {
    result[key] = isObject(value) ? mergePreferences(result[key], value) : value;
  }
  return result;
}
