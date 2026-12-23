import path from 'path'

/**
 * A POSIX-style absolute path as this machine spells it: the same string on macOS and Linux, `D:\r\web` on Windows.
 * For a test whose code resolves paths against the host and whose expected value can be host-shaped. A test about
 * how the code reads a path of one system on any other passes `platform` to the code instead.
 */
export function hostPath(posixPath: string): string {
  return path.resolve(posixPath)
}
