import { configDefaults, defineConfig } from 'vitest/config'

// Times each prompt to the millisecond, so it runs after the other tests, on its own: beside them it reads several
// times too high
const TIMING_TESTS = 'tests/shell/powershell-hook-overhead.test.ts'

export default defineConfig({
  // Mirrors tsup.config.ts's `define` — __WORKSCRIBE_VERSION__ is a build-time
  // constant with no vitest equivalent otherwise.
  define: {
    __WORKSCRIBE_VERSION__: JSON.stringify('0.0.0-test'),
  },
  test: {
    environment: 'node',
    // Windows runners start processes and write SQLite files much slower than Linux or macOS ones
    testTimeout: process.platform === 'win32' ? 30_000 : 5_000,
    setupFiles: ['./tests/setup.ts'],
    clearMocks: true,
    unstubEnvs: true,
    // Each project lists its own files: a list here would be added to both, and run everything twice
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: [...configDefaults.exclude, TIMING_TESTS],
          sequence: { groupOrder: 0 },
        },
      },
      { extends: true, test: { name: 'timing', include: [TIMING_TESTS], sequence: { groupOrder: 1 } } },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/db/migrations/**', 'src/**/__mocks__/**'],
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
    },
  },
})
