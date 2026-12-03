import os from 'os'
import type { DataJob } from './types'
import { createProjectDimensionsJob } from './project-dimensions'
import { probeDirectory } from '../../capture/git'
import { summaryAnchorsJob } from './summary-anchors'
import { dropOldSessionsJob } from './drop-old-sessions'
import { ticketRefsJob } from './ticket-refs'
import { scrubSecretsJob } from './scrub-secrets'
import { readOnlyCommandsJob } from './read-only-commands'
import { npxFlagCommandsJob } from './npx-flag-commands'
import { summaryDaysJob } from './summary-days'
import { stdinScriptCommandsJob } from './stdin-script-commands'
import { languageCommandsJob } from './language-commands'
import { createParentDirectoryProjectsJob } from './parent-directory-projects'

// Ordered list — append only. Jobs run in this order and a job only starts once every job before it is done, so a
// later job can rely on an earlier one. To change what a job does for rows it already handled, bump its version:
// the runner calls its `prepare` and runs it again over every row. Never bump `summary-anchors`: it reads the old
// session tables, which `drop-old-sessions` removes once it has run. Append new jobs before `drop-old-sessions`, not
// after: in the stuck state it accepts (a failed `summary-anchors` check) it fails on every run, and the runner never
// starts a job after a failed one. `ticket-refs` reads `events.branch_id`: bump it whenever `project-dimensions` is bumped.
// `parent-directory-projects` writes `events.attributed_project_id`, which `project-dimensions` never touches, so a bump of
// that one does not undo it; the jobs that read an event's project (`project-dimensions`' clean-up of projects, `ticket-refs`)
// read the column too.
export const JOBS: DataJob[] = [
  createProjectDimensionsJob({ probeDirectory }),
  summaryAnchorsJob,
  ticketRefsJob,
  scrubSecretsJob,
  readOnlyCommandsJob,
  npxFlagCommandsJob,
  summaryDaysJob,
  stdinScriptCommandsJob,
  createParentDirectoryProjectsJob({ homeDir: os.homedir() }),
  languageCommandsJob,
  dropOldSessionsJob,
]
