import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/capture', () => ({
  captureCommand: vi.fn(),
}))

import { Command } from 'commander'
import { captureCommand } from '../../src/capture'
import { registerCapture } from '../../src/cli/capture'

const mockCaptureCommand = captureCommand as ReturnType<typeof vi.fn>

function makeProgram() {
  const program = new Command()
  program.exitOverride()
  registerCapture(program)
  return program
}

describe('workscribe _capture', () => {
  describe('missing required options', () => {
    it('does not call captureCommand when --cmd is absent', async () => {
      await makeProgram().parseAsync(['_capture', '--cwd', '/repo'], { from: 'user' })
      expect(mockCaptureCommand).not.toHaveBeenCalled()
    })

    it('does not call captureCommand when --cwd is absent', async () => {
      await makeProgram().parseAsync(['_capture', '--cmd', 'git status'], { from: 'user' })
      expect(mockCaptureCommand).not.toHaveBeenCalled()
    })

    it('does not call captureCommand when both are absent', async () => {
      await makeProgram().parseAsync(['_capture'], { from: 'user' })
      expect(mockCaptureCommand).not.toHaveBeenCalled()
    })
  })

  describe('valid invocation', () => {
    it('calls captureCommand with correct args', async () => {
      await makeProgram().parseAsync(
        ['_capture', '--cmd', 'git commit', '--cwd', '/repo', '--exit', '0', '--duration', '150'],
        { from: 'user' }
      )
      expect(mockCaptureCommand).toHaveBeenCalledWith({
        command: 'git commit',
        cwd: '/repo',
        exitCode: 0,
        durationMs: 150,
        gitBefore: undefined,
        linesAdded: null,
        linesRemoved: null,
      })
    })

    it('passes the action of a file, and where a renamed file came from', async () => {
      await makeProgram().parseAsync(
        ['_capture', '--type', 'code_edit', '--file', 'a.ts', '--action', 'create', '--cwd', '/repo'],
        { from: 'user' }
      )
      await makeProgram().parseAsync(
        ['_capture', '--type', 'file_rename', '--file', 'b.ts', '--from', 'a.ts', '--cwd', '/repo'],
        { from: 'user' }
      )

      expect(mockCaptureCommand).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ type: 'code_edit', action: 'create' })
      )
      expect(mockCaptureCommand).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ type: 'file_rename', file: 'b.ts', from: 'a.ts' })
      )
    })

    it('passes null for optional numeric args when omitted', async () => {
      await makeProgram().parseAsync(['_capture', '--cmd', 'ls', '--cwd', '/'], { from: 'user' })
      expect(mockCaptureCommand).toHaveBeenCalledWith({
        command: 'ls',
        cwd: '/',
        exitCode: null,
        durationMs: null,
        gitBefore: undefined,
        linesAdded: null,
        linesRemoved: null,
      })
    })

    it("passes an edit's line counts", async () => {
      await makeProgram().parseAsync(
        [
          '_capture',
          '--type',
          'code_edit',
          '--file',
          'a.ts',
          '--cwd',
          '/repo',
          '--lines-added',
          '12',
          '--lines-removed',
          '0',
        ],
        { from: 'user' }
      )
      expect(mockCaptureCommand).toHaveBeenCalledWith(expect.objectContaining({ linesAdded: 12, linesRemoved: 0 }))
    })

    it('treats a line count that is not a non-negative integer as unknown', async () => {
      await makeProgram().parseAsync(
        [
          '_capture',
          '--type',
          'code_edit',
          '--file',
          'a.ts',
          '--cwd',
          '/repo',
          '--lines-added',
          '-3',
          '--lines-removed',
          'x',
        ],
        { from: 'user' }
      )
      expect(mockCaptureCommand).toHaveBeenCalledWith(expect.objectContaining({ linesAdded: null, linesRemoved: null }))
    })

    it('still captures an event sent with an option it does not know', async () => {
      await makeProgram().parseAsync(
        ['_capture', '--type', 'code_edit', '--file', 'a.ts', '--cwd', '/repo', '--from-newer-extension', 'yes'],
        { from: 'user' }
      )
      expect(mockCaptureCommand).toHaveBeenCalledWith(expect.objectContaining({ type: 'code_edit', file: 'a.ts' }))
    })

    it('still captures an edit whose line-count flag has no value, with that count unknown', async () => {
      await makeProgram().parseAsync(
        [
          '_capture',
          '--type',
          'code_edit',
          '--file',
          'a.ts',
          '--cwd',
          '/repo',
          '--lines-removed',
          '2',
          '--lines-added',
        ],
        { from: 'user' }
      )
      expect(mockCaptureCommand).toHaveBeenCalledWith(expect.objectContaining({ linesAdded: null, linesRemoved: 2 }))
    })

    it('passes gitBefore when --git-before is provided', async () => {
      await makeProgram().parseAsync(['_capture', '--cmd', 'git push', '--cwd', '/repo', '--git-before', 'abc123'], {
        from: 'user',
      })
      expect(mockCaptureCommand).toHaveBeenCalledWith(expect.objectContaining({ gitBefore: 'abc123' }))
    })
  })

  describe('error handling', () => {
    it('swallows errors thrown by captureCommand without surfacing them', async () => {
      mockCaptureCommand.mockImplementation(() => {
        throw new Error('DB write failed')
      })
      await expect(
        makeProgram().parseAsync(['_capture', '--cmd', 'npm install', '--cwd', '/repo'], { from: 'user' })
      ).resolves.not.toThrow()
    })
  })
})
