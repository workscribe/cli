import { onTestFinished, vi } from 'vitest'

/** Makes `process.exit` throw `exit` for the rest of the test, so a command that stops can be awaited with `rejects`. */
export function throwOnExit(): void {
  const spy = vi.spyOn(process, 'exit').mockImplementation((() => {
    throw new Error('exit')
  }) as never)
  onTestFinished(() => spy.mockRestore())
}
