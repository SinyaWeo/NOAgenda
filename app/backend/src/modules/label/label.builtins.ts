/**
 * The built-in label pack every user has. Keys are stable (stored in `labels.builtinKey`, in template
 * snapshots and in audit entries); never rename or reuse one. Titles: frontend catalog `labels.builtin.<key>`
 * and backend locale `label.json` (used to recognise them in imports); `title` here is the English fallback
 * stored in the row. Removing an entry leaves its row (tasks still use it) but it is no longer refreshed.
 */
export const BUILTIN_LABELS = [
  { key: 'urgent', title: 'Urgent', color: '#ef4444' },
  { key: 'important', title: 'Important', color: '#f97316' },
  { key: 'bug', title: 'Bug', color: '#e11d48' },
  { key: 'feature', title: 'Feature', color: '#3b82f6' },
  { key: 'idea', title: 'Idea', color: '#8b5cf6' },
  { key: 'question', title: 'Question', color: '#06b6d4' },
  { key: 'waiting', title: 'Waiting', color: '#f59e0b' },
  { key: 'blocked', title: 'Blocked', color: '#6b7280' },
] as const;

export type BuiltinLabelKey = (typeof BUILTIN_LABELS)[number]['key'];
