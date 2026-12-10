export type TaskDetail = {
  id: string;
  title: string;
  description: string;
  descriptionEditable: boolean;
  bodyVersion: string | null;
  completed: boolean;
  due: string | null;
  deadline: string | null;
  /** The day it becomes relevant, and whether it is drawn across the days up to its do date. */
  start: string | null;
  multiDay: boolean;
  priority: number;
  projectId: string | null;
  labelIds: string[];
  recurrence: string | null;
  subtask: boolean;
  assigneeId: string | null;
};

/** Someone a task can be given to; the list holds names, never addresses. */
export type Person = { id: string; name: string; you: boolean };

export type TaskEdit =
  | { field: "title"; value: string }
  | { field: "description"; value: string; bodyVersion: string }
  | { field: "priority"; value: number }
  | { field: "project"; id: string | null }
  | { field: "assignee"; id: string | null }
  | { field: "label"; id: string; selected: boolean }
  | { field: "dueDate"; value: string }
  | { field: "dueTime"; value: string | null }
  | { field: "dueClear" }
  | { field: "deadline"; value: string | null }
  | { field: "start"; value: string | null }
  | { field: "multiDay"; on: boolean }
  /** Words for OpenTodo to read into its rule, or null to stop repeating. */
  | { field: "repeat"; value: string | null };

/** What the task screen shows: the saved task and any text not yet saved. */
export type TaskDraft = {
  task: TaskDetail;
  title: string;
  body: string;
  /** The saved text the body started from, and the version that guards replacing it. */
  base: { text: string; version: string | null };
  /** Changes when the editor must be rebuilt from the saved text. */
  revision: number;
};

export function openDraft(task: TaskDetail): TaskDraft {
  return { task, title: task.title, body: task.description, base: { text: task.description, version: task.bodyVersion }, revision: 0 };
}

export const titleChanged = (draft: TaskDraft) => draft.title.trim() !== draft.task.title.trim();
export const bodyChanged = (draft: TaskDraft) => draft.body !== draft.base.text;

/** Takes a newer copy of the task without dropping unsaved text. */
export function receiveTask(draft: TaskDraft, task: TaskDetail): TaskDraft {
  const title = titleChanged(draft) ? draft.title : task.title;
  // The same text under a new version can still be replaced safely.
  if (task.description === draft.base.text) {
    return { ...draft, task, title, base: { text: draft.base.text, version: task.bodyVersion } };
  }
  // Someone else changed the text. Unsaved work keeps the old version, so saving it is refused.
  if (bodyChanged(draft)) return { ...draft, task, title };
  return { ...openDraft(task), title, revision: draft.revision + 1 };
}

/** Records that `sent` is now the saved text. */
export function savedBody(draft: TaskDraft, task: TaskDetail, sent: string): TaskDraft {
  return { ...draft, task, title: titleChanged(draft) ? draft.title : task.title, base: { text: sent, version: task.bodyVersion } };
}
