import { invoke } from "@tauri-apps/api/core";

export interface InboxTask {
  id: string;
  title: string;
  description: string;
  priority: number;
  createdAt: number;
  position: number;
  pendingSync: boolean;
  hasRichNotes: boolean;
}

export interface SyncStatus {
  state: string;
  pendingCount: number;
  blockedCount: number;
  cursor: number;
  lastSyncedAt: number | null;
  message: string | null;
}

export function listInboxTasks(includeCompleted: boolean, includeDeleted: boolean): Promise<InboxTask[]> {
  return invoke<InboxTask[]>("list_inbox_tasks", { includeCompleted, includeDeleted });
}

export function createInboxTask(title: string): Promise<InboxTask> {
  return invoke<InboxTask>("create_inbox_task", { title });
}

export function updateInboxTask(taskId: string, title: string, description: string): Promise<InboxTask> {
  return invoke<InboxTask>("update_inbox_task", { taskId, title, description });
}

export function setInboxTaskCompleted(taskId: string, completed: boolean): Promise<void> {
  return invoke<void>("set_inbox_task_completed", { taskId, completed });
}

export function moveInboxTaskToTrash(taskId: string): Promise<void> {
  return invoke<void>("move_inbox_task_to_trash", { taskId });
}

export function restoreInboxTask(taskId: string): Promise<void> {
  return invoke<void>("restore_inbox_task", { taskId });
}

export function getSyncStatus(): Promise<SyncStatus> {
  return invoke<SyncStatus>("get_sync_status");
}

export function synchronizeNow(): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_now");
}

export function retryBlockedSync(): Promise<void> {
  return invoke<void>("retry_blocked_sync");
}
