import { invoke } from "@tauri-apps/api/core";

export interface InboxTask {
  id: string;
  title: string;
  priority: number;
  createdAt: number;
  position: number;
  pendingSync: boolean;
}

export interface SyncStatus {
  state: string;
  pendingCount: number;
  blockedCount: number;
  cursor: number;
  lastSyncedAt: number | null;
  message: string | null;
}

export function listInboxTasks(): Promise<InboxTask[]> {
  return invoke<InboxTask[]>("list_inbox_tasks");
}

export function createInboxTask(title: string): Promise<InboxTask> {
  return invoke<InboxTask>("create_inbox_task", { title });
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
