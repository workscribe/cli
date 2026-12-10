import { describe, it, expect, vi, afterEach } from 'vitest'
import { Readable } from 'stream'
import { readAllStdin } from '../../src/utils/stdin'

/** Stands a stream in for process.stdin for the length of one test. */
function pipeIn(stream: Readable): void {
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(stream as unknown as typeof process.stdin)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('readAllStdin', () => {
  it('reads what is piped in', async () => {
    pipeIn(Readable.from(['## api — 1h\n']))

    await expect(readAllStdin()).resolves.toBe('## api — 1h\n')
  })

  it('joins the chunks, keeping a character that is split between two', async () => {
    const bytes = Buffer.from('ab—cd', 'utf-8')
    pipeIn(Readable.from([bytes.subarray(0, 3), bytes.subarray(3)], { objectMode: false }))

    await expect(readAllStdin()).resolves.toBe('ab—cd')
  })

  it('is empty for an empty pipe', async () => {
    pipeIn(Readable.from([]))

    await expect(readAllStdin()).resolves.toBe('')
  })

  it('rejects when the stream fails', async () => {
    const stream = new Readable({
      read() {
        this.destroy(new Error('EPIPE'))
      },
    })
    pipeIn(stream)

    await expect(readAllStdin()).rejects.toThrow('EPIPE')
  })

  it('rejects when the stream closes before it ends', async () => {
    const stream = new Readable({ read() {} })
    pipeIn(stream)
    const reading = readAllStdin()

    stream.destroy()

    await expect(reading).rejects.toThrow()
  })
})
