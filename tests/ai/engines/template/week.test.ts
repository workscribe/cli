import { describe, it, expect } from 'vitest'
import { renderWeekByProject, weekByProject, type BranchWeek } from '../../../../src/ai/engines/template/week'
import { commit, event, onBranch, session } from './fixtures'
import type { EventPayload, SessionPayload } from '../../../../src/ai/types'

function at(base: EventPayload, capturedAt: string, branch: string | null): EventPayload {
  return { ...onBranch(branch, base), capturedAt }
}

function week(days: { date: string; sessions: SessionPayload[] }[]) {
  return { by: 'project' as const, weekStart: '2026-11-02', weekEnd: '2026-11-04', days }
}

/** Every bullet a branch tells over the week, whoever told it and whatever day. */
const bulletsOf = (branch: BranchWeek): string[] =>
  branch.days.flatMap((day) => [...day.notes, ...day.parts.flatMap((part) => part.bullets)])

const agentAt = (category: string, capturedAt: string, branch: string | null, agentSessionId = 1) => ({
  ...at(event(category), capturedAt, branch),
  source: 'claude-code',
  agentSessionId,
})
const conversation = (id: number, sessionId: string, recap: string | null = null) => ({
  id,
  sessionId,
  source: 'claude-code',
  lastSeenAt: '2026-11-03T12:00:00.000Z',
  recap,
})
const cli = (events: ReturnType<typeof event>[], overrides = {}) =>
  session(events, { project: 'cli', projectId: 1, branches: ['main'], ...overrides })

describe('weekByProject: what a commit changed', () => {
  it('tells the size of a commit like the day does, since the commit line is shared', () => {
    const sized = { ...commit('fix: token', 'main'), size: { files: 3, added: 20, removed: 4 } }
    const day = cli([at(event('testing'), '2026-11-02T09:00:00.000Z', 'main')], {
      commits: [sized, commit('docs: notes', 'main')],
    })

    const [project] = weekByProject(week([{ date: '2026-11-02', sessions: [day] }]))

    expect(bulletsOf(project.branches[0])).toEqual(
      expect.arrayContaining(['Committed: fix: token (3 files, +20 −4)', 'Committed: docs: notes'])
    )
  })
})

describe('weekByProject: the hash of a commit', () => {
  const hashed = (subject: string, hash: string | null) => ({ ...commit(subject, 'main'), hash })
  const dayWith = (commits: ReturnType<typeof hashed>[]) =>
    cli([at(event('testing'), '2026-11-02T09:00:00.000Z', 'main')], { commits })

  it('tells the hash like the day does, and keeps the line of a commit with none', () => {
    const [project] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [dayWith([hashed('fix: token', '385100a'), hashed('docs: notes', null)])] },
      ])
    )

    expect(bulletsOf(project.branches[0])).toEqual(
      expect.arrayContaining(['Committed: fix: token (385100a)', 'Committed: docs: notes'])
    )
  })

  it('tells a commit once when two days both hold it', () => {
    const same = [hashed('fix: token', '385100a')]
    const days = [
      { date: '2026-11-02', sessions: [dayWith(same)] },
      { date: '2026-11-03', sessions: [dayWith(same)] },
    ]

    const [project] = weekByProject(week(days))

    expect(bulletsOf(project.branches[0]).filter((bullet) => bullet.startsWith('Committed'))).toEqual([
      'Committed: fix: token (385100a)',
    ])
  })
})

describe('weekByProject', () => {
  it('lays each branch out day by day, a date line each, with each day told by its own work', () => {
    const monday = cli([at(event('testing'), '2026-11-02T10:00:00.000Z', 'main')], {
      commits: [{ ...commit('fix: token', 'main'), committedAt: '2026-11-02T10:05:00.000Z' }],
    })
    const tuesday = cli([at(event('building'), '2026-11-03T10:00:00.000Z', 'main')])

    const [project] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [monday] },
        { date: '2026-11-03', sessions: [tuesday] },
      ])
    )

    expect(project.branches).toEqual([
      {
        branch: 'main',
        days: [
          {
            date: '2026-11-02',
            notes: [],
            parts: [{ label: 'You', bullets: ['Committed: fix: token', 'Tests passing'] }],
          },
          { date: '2026-11-03', notes: [], parts: [{ label: 'You', bullets: ['Build passing'] }] },
        ],
      },
    ])
  })

  it('gathers each project across the week, in the order of its first activity', () => {
    const site = session([at(event('building'), '2026-11-03T11:00:00.000Z', 'main')], {
      project: 'site',
      projectId: 2,
      branches: ['main'],
    })

    const projects = weekByProject(
      week([
        { date: '2026-11-02', sessions: [cli([at(event('testing'), '2026-11-02T10:00:00.000Z', 'main')])] },
        { date: '2026-11-03', sessions: [cli([at(event('testing'), '2026-11-03T10:00:00.000Z', 'main')]), site] },
      ])
    )

    expect(projects.map((project) => project.project)).toEqual(['cli', 'site'])
    expect(projects[0].branches[0].days.map((day) => day.date)).toEqual(['2026-11-02', '2026-11-03'])
  })

  it('tells each day of a thread that crosses midnight under its own date line', () => {
    const thread = cli(
      [
        at(event('testing'), '2026-11-02T10:00:00.000Z', 'main'),
        at(event('building'), '2026-11-04T10:00:00.000Z', 'main'),
      ],
      {}
    )

    const [project] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(project.branches[0].days.map((day) => [day.date, bulletsOf({ branch: 'main', days: [day] })])).toEqual([
      ['2026-11-02', ['Tests passing']],
      ['2026-11-04', ['Build passing']],
    ])
  })

  it('tells each agent session and you apart under every day', () => {
    const thread = cli(
      [
        agentAt('testing', '2026-11-02T10:00:00.000Z', 'main', 1),
        agentAt('building', '2026-11-02T10:10:00.000Z', 'main', 2),
        at(event('testing', {}, 1), '2026-11-02T10:20:00.000Z', 'main'),
      ],
      { agentSessions: [conversation(1, 'aaaaaa11'), conversation(2, 'bbbbbb22')] }
    )

    const [project] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(project.branches[0].days[0].parts).toEqual([
      { label: 'Claude Code (aaaaaa)', bullets: ['Tests passing'] },
      { label: 'Claude Code (bbbbbb)', bullets: ['Build passing'] },
      { label: 'You', bullets: ['Tests failing'] },
    ])
  })

  it("tells each agent session's own recaps on the branch and day they were made, never one latest recap everywhere", () => {
    const recap = (capturedAt: string, text: string) => ({ capturedAt, text })
    const thread = (branch: string, capturedAt: string, text: string) =>
      session([agentAt('testing', capturedAt, branch)], {
        project: 'cli',
        projectId: 1,
        branches: [branch],
        agentSessions: [
          { ...conversation(1, 'aaaaaa11', 'The conversation latest'), recaps: [recap(capturedAt, text)] },
        ],
      })

    const [project] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [thread('feat/a', '2026-11-02T10:00:00.000Z', 'Did a')] },
        { date: '2026-11-03', sessions: [thread('feat/b', '2026-11-03T10:00:00.000Z', 'Did b')] },
      ])
    )

    expect(project.branches.map((branch) => bulletsOf(branch))).toEqual([
      ['Tests passing', 'Claude Code: Did a'],
      ['Tests passing', 'Claude Code: Did b'],
    ])
  })

  it('tells a thread that spans branches under each of them', () => {
    const thread = cli(
      [
        at(event('testing'), '2026-11-02T10:00:00.000Z', 'feat/a'),
        at(event('building'), '2026-11-02T11:00:00.000Z', 'feat/b'),
      ],
      { branches: ['feat/a', 'feat/b'] }
    )

    const [project] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(project.branches.map((branch) => [branch.branch, bulletsOf(branch)])).toEqual([
      ['feat/a', ['Tests passing']],
      ['feat/b', ['Build passing']],
    ])
  })

  it("keeps a thread's leading no-branch events with that thread, not with another thread's last branch", () => {
    const first = cli([at(event('testing'), '2026-11-02T10:00:00.000Z', 'feat/a')], { branches: ['feat/a'] })
    // Starts outside a repo, then works on main: its no-branch build belongs to main, as the day tells it
    const second = cli([
      at(event('building'), '2026-11-03T09:00:00.000Z', null),
      at(event('testing', {}, 1), '2026-11-03T10:00:00.000Z', 'main'),
    ])

    const [project] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [first] },
        { date: '2026-11-03', sessions: [second] },
      ])
    )

    expect(project.branches.map((branch) => [branch.branch, bulletsOf(branch)])).toEqual([
      ['feat/a', ['Tests passing']],
      ['main', ['Tests failing', 'Build passing']],
    ])
  })

  it('tells every commit of a busy branch, with no fold into "plus N more"', () => {
    const commits = Array.from({ length: 9 }, (_unused, index) => commit(`fix: ${index}`, 'main'))
    const thread = cli([at(event('testing'), '2026-11-02T10:00:00.000Z', 'main')], { commits })

    const [{ branches }] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(bulletsOf(branches[0]).filter((bullet) => bullet.startsWith('Committed'))).toHaveLength(9)
  })

  it('keeps two captured commits with the same subject on different days, and tells one commit once', () => {
    const wip = (committedAt: string) => ({ ...commit('wip', 'main'), committedAt })
    const dayOf = (capturedAt: string, commits: ReturnType<typeof wip>[]) =>
      cli([at(event('testing'), capturedAt, 'main')], { commits })

    const [{ branches }] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [dayOf('2026-11-02T10:00:00.000Z', [wip('2026-11-02T10:00:00.000Z')])] },
        {
          date: '2026-11-03',
          sessions: [
            dayOf('2026-11-03T10:00:00.000Z', [wip('2026-11-03T10:00:00.000Z')]),
            dayOf('2026-11-03T11:00:00.000Z', [wip('2026-11-03T10:00:00.000Z')]),
          ],
        },
      ])
    )

    expect(bulletsOf(branches[0]).filter((bullet) => bullet.startsWith('Committed'))).toHaveLength(2)
  })

  it("tells a commit with no time once for the branch, though every day's thread lists it", () => {
    const undated = { ...commit('wip from the agent', 'main'), committedAt: null }
    const onDay = (capturedAt: string) => cli([at(event('testing'), capturedAt, 'main')], { commits: [undated] })

    const [{ branches }] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [onDay('2026-11-02T10:00:00.000Z')] },
        { date: '2026-11-03', sessions: [onDay('2026-11-03T10:00:00.000Z')] },
      ])
    )

    const told = branches[0].days.filter((day) =>
      day.parts.some((part) => part.bullets.includes('Committed: wip from the agent'))
    )
    expect(told.map((day) => day.date)).toEqual(['2026-11-02'])
  })

  it('keeps two projects with the same name apart, and names work outside any project by its folder', () => {
    const api = (projectId: number | null, project: string) =>
      session([at(event('testing'), '2026-11-02T10:00:00.000Z', null)], { project, projectId, branches: [] })

    const projects = weekByProject(
      week([
        {
          date: '2026-11-02',
          sessions: [api(1, 'api'), api(2, 'api'), api(null, '~/scripts'), api(null, '~/scripts')],
        },
      ])
    )

    expect(projects.map((project) => project.project)).toEqual(['api', 'api', '~/scripts'])
    expect(projects[2].branches[0].branch).toBeNull()
  })

  it('says a branch was worked on when nothing it did is told', () => {
    const thread = cli([at(event('exploring'), '2026-11-02T10:00:00.000Z', 'main')])

    const [{ branches }] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(bulletsOf(branches[0])).toEqual(['Explored and ran commands'])
  })

  it('puts a note first under its day, before the parts', () => {
    const thread = cli([
      at(event('note', { text: 'blocked on staging' }), '2026-11-02T09:00:00.000Z', 'main'),
      at(event('testing'), '2026-11-02T10:00:00.000Z', 'main'),
    ])

    const [{ branches }] = weekByProject(week([{ date: '2026-11-02', sessions: [thread] }]))

    expect(branches[0].days[0].notes).toEqual(['Note: blocked on staging'])
  })
})

describe('renderWeekByProject', () => {
  it('writes a ## section per project, a ### block per branch and a date line where each day starts', () => {
    const text = renderWeekByProject([
      {
        project: 'cli',
        branches: [
          {
            branch: 'main',
            days: [
              {
                date: '2026-11-02',
                notes: ['Note: blocked'],
                parts: [{ label: 'Claude Code (aaaaaa)', bullets: ['Committed: fix: token', 'Tests passing'] }],
              },
              { date: '2026-11-03', notes: [], parts: [{ label: 'You', bullets: ['Build passing'] }] },
            ],
          },
          {
            branch: null,
            days: [{ date: '2026-11-04', notes: [], parts: [{ label: 'You', bullets: ['Tests passing'] }] }],
          },
        ],
      },
    ])

    expect(text).toBe(
      [
        '## cli',
        '### main\nMon 2 Nov\n- Note: blocked\nClaude Code (aaaaaa):\n- Committed: fix: token\n- Tests passing\nTue 3 Nov\nYou:\n- Build passing',
        '### (no branch)\nWed 4 Nov\nYou:\n- Tests passing',
      ].join('\n\n')
    )
  })
})

describe('weekByProject: the languages and kind of work of a project (WOR-173)', () => {
  const monday = (events: EventPayload[], overrides = {}) =>
    week([{ date: '2026-11-02', sessions: [cli(events, overrides)] }])
  const editOf = (changedPath: string) => ({
    ...at(event('code_edit'), '2026-11-02T10:00:00.000Z', 'main'),
    changedPath,
  })

  it('tells the languages and kind the project has, in its text heading', () => {
    const projects = weekByProject(monday([editOf('src/a.ts')], { languages: ['TypeScript'], kindOfWork: 'CLI' }))

    expect(projects[0].label).toBe('TypeScript, CLI')
    expect(renderWeekByProject(projects).split('\n')[0]).toBe('## cli (TypeScript, CLI)')
  })

  it('tells the languages of the files changed over the whole week, across days', () => {
    const tuesday = cli([{ ...editOf('tools/a.py'), capturedAt: '2026-11-03T10:00:00.000Z' }], {
      languages: ['TypeScript'],
      kindOfWork: 'CLI',
    })
    const monday = cli([editOf('tools/b.py'), editOf('tools/c.py')], { languages: ['TypeScript'], kindOfWork: 'CLI' })

    const [project] = weekByProject(
      week([
        { date: '2026-11-02', sessions: [monday] },
        { date: '2026-11-03', sessions: [tuesday] },
      ])
    )

    expect(project.label).toBe('Python, CLI')
  })

  it('takes the stack languages when only Markdown was changed', () => {
    const [project] = weekByProject(monday([editOf('README.md')], { languages: ['TypeScript'], kindOfWork: 'CLI' }))

    expect(project.label).toBe('TypeScript, CLI')
  })

  it("tells a correction's languages whatever was changed", () => {
    const [project] = weekByProject(
      monday([editOf('a.py')], { languages: ['Go'], languagesCorrected: true, kindOfWork: 'Backend' })
    )

    expect(project.label).toBe('Go, Backend')
  })

  it('gives each project of the week its own label', () => {
    const web = session([at(event('testing'), '2026-11-02T11:00:00.000Z', 'main')], {
      project: 'web',
      projectId: 2,
      branches: ['main'],
      languages: ['TypeScript'],
      kindOfWork: 'Full-stack',
    })
    const projects = weekByProject(
      week([
        {
          date: '2026-11-02',
          sessions: [cli([at(event('testing'), '2026-11-02T10:00:00.000Z', 'main')], { kindOfWork: 'CLI' }), web],
        },
      ])
    )

    expect(projects.map((project) => project.label)).toEqual(['CLI', 'TypeScript, Full-stack'])
  })

  it('adds no label, and keeps the heading it had, for a project with nothing to say', () => {
    const projects = weekByProject(monday([at(event('testing'), '2026-11-02T10:00:00.000Z', 'main')]))

    expect(projects[0]).not.toHaveProperty('label')
    expect(renderWeekByProject(projects).split('\n')[0]).toBe('## cli')
  })
})
