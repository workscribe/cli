const STDIN_ENCODING = 'utf-8'

/** True when stdin is a terminal — reading it would wait for typing rather than piped input. */
export function isStdinInteractive(): boolean {
  return Boolean(process.stdin.isTTY)
}

/**
 * Everything piped into the process. Rejects if stdin can't be read, or closes before it ends. It reads the stream
 * rather than file descriptor 0, which throws on Windows pipes.
 */
export async function readAllStdin(): Promise<string> {
  process.stdin.setEncoding(STDIN_ENCODING)
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}
