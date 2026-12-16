import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      reporter: ['text-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/cli.ts', 'src/**/*.test.ts', '**/*.test.*', '**/__tests__/**'],
      // Elevação onda 7 (16/12/2026): thresholds ratchet no piso medido
      // (statements/branches/functions/lines); meta >=90/85/90/90.
      thresholds: { statements: 93, branches: 87, functions: 90, lines: 94 },
    },
  },
});
