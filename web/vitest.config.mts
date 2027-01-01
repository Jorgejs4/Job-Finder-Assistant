import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node", include: ["{app,lib}/**/*.test.{ts,tsx}"], testTimeout: 20000,
    // Para que CI sepa qué líneas nuevas quedan sin probar. Las pantallas (.tsx) las prueba `npm run qa`.
    coverage: { include: ["{app,lib,scripts}/**/*.ts"], exclude: ["**/*.test.ts"], reporter: ["lcov"] },
  },
});
