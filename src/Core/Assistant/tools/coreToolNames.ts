// Catalogue names of the core tools, defined once. Every tool is named `area.name` (see
// `ASSISTANT_TOOL_NAME_PATTERN`), core tools included, so the undo tool is
// `core.undo_last_change`. The catalogue, the executor and the system prompt import these
// constants instead of spelling the names out.

/** The area prefix every core tool name starts with. */
export const CORE_TOOL_AREA_PREFIX = 'core.';

/** Catalogue name of each core tool. */
export const CORE_TOOL_NAMES = {
  workspaceSummary: 'core.workspace_summary',
  worklist: 'core.worklist',
  nextActions: 'core.next_actions',
  changesSinceLastAnswer: 'core.changes_since_last_answer',
  recentFailures: 'core.recent_failures',
  readReference: 'core.read_reference',
  loadTools: 'core.load_tools',
  requestInput: 'core.request_input',
  undoLastChange: 'core.undo_last_change',
} as const;

export type CoreToolName = (typeof CORE_TOOL_NAMES)[keyof typeof CORE_TOOL_NAMES];
