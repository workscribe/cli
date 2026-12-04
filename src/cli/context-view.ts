// What `context` tells about the thread it answers with.
import type { EventRow } from '../db/types'
import type { AgentSessionInfo } from '../db/agent-sessions'
import { readConfig } from '../config'
import { renderSessionStory } from '../ai/engines/template/story'
import { spanToPayload, locationContextFrom } from '../summary/payload'
import { payloadLabelFields, projectLabelFields } from '../summary/project-label'
import type { ThreadContext, WorkSpan } from '../summary/thread-context'
import type { ThreadAnswer } from './context-threads'

export type { WorkSpan } from '../summary/thread-context'

export interface ContextView extends WorkSpan {
  summary: string
  events: EventRow[]
  agentSessions: AgentSessionInfo[]
  threaded: Pick<ThreadContext, 'thread' | 'block' | 'alongside'>
}

/**
 * A template summary rendered from the span's events — templates are never stored, so it can't go stale. It tells
 * only the commits Workscribe captured: no git lookups, so the VS Code extension's 5 s answer holds.
 */
function renderTemplateSummary(
  span: WorkSpan,
  { events, agentSessions, stack, projectPaths }: Omit<ThreadAnswer, 'threadId' | 'context'>
): string {
  const config = readConfig()
  const payload = spanToPayload({ ...span, events }, span.date, {
    context: locationContextFrom(config),
    agentSessions,
  })
  // The span carries no project, so its heading gets the languages and kind from the thread's project (WOR-173); this
  // command knows no changed paths, so the languages are the correction's or the stack's
  const label = projectLabelFields({ stack, projectPaths: projectPaths ?? [], projectStack: config.projectStack })
  return renderSessionStory({ ...payload, ...payloadLabelFields(label) }, config.summary?.includeCategories ?? [])
}

export function threadViewOf({ context, events, agentSessions, stack, projectPaths }: ThreadAnswer): ContextView {
  const { savedSummary, thread, block, alongside, ...span } = context
  return {
    ...span,
    // The best stored summary for the thread, or the template's so the VS Code status bar is never empty
    summary: savedSummary ?? renderTemplateSummary(span, { events, agentSessions, stack, projectPaths }),
    events,
    agentSessions,
    threaded: { thread, block, alongside },
  }
}
