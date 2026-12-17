import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['src/**/*.test.ts'],
    // npm run coverage. The renderer and preload are not unit tested, so they are left out of the report.
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      reporter: ['text-summary', 'html', 'lcov'],
      include: ['src/shared/**/*.ts', 'src/main/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts'],
      // A floor for the pure logic in src/shared, a little under what it has today, so coverage
      // cannot quietly drop. src/main is reported but not held to a number: most of it needs Electron.
      thresholds: {
        // Measured December 2026: statements and lines 95, branches 85, functions 86.
        'src/shared/**': { statements: 93, branches: 82, functions: 84, lines: 93 }
      }
    }
  }
})
