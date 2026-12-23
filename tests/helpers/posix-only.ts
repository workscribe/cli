import { it } from 'vitest'

/**
 * A test about something Windows does not have (file mode bits, a symlink right). On Windows it is skipped and the
 * reason, which names the ticket that owns it, shows beside the test's name in the run.
 */
export function itPosixOnly(reason: string, name: string, test: () => void | Promise<void>): void {
  if (process.platform === 'win32') {
    it.skip(`${name} (skipped on Windows: ${reason})`, test)
    return
  }
  it(name, test)
}
