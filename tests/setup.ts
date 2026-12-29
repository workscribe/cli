import { vi } from 'vitest'

// Globally suppress CLI output — every command handler imports logger.
// Tests that want to assert on log calls just import { log } from
// '../../src/utils/logger' and cast to the mock type; the vi.fn() instances
// are provided here and their call history is cleared by clearMocks: true.
vi.mock('../src/utils/logger', () => ({
  log: {
    plain: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    notice: vi.fn(),
  },
  debugLog: vi.fn(),
}))

// Never the developer's real marker: a machine where Workscribe was uninstalled would have every capture test fail.
// The tests of the marker itself unmock it
vi.mock('../src/utils/uninstalled', () => ({
  uninstalledFlagPath: () => '/nowhere/.workscribe-uninstalled',
  isUninstalled: vi.fn(() => false),
  readUninstallMark: vi.fn(() => null),
  markUninstalled: vi.fn(),
  clearUninstalled: vi.fn(),
}))

// A git hook (the pre-commit one runs this suite) sets variables that point git at this repository, which the git
// commands a test runs in its own temporary repository would inherit
for (const name of [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
]) {
  delete process.env[name]
}
