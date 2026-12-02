import { invoke } from "@tauri-apps/api/core";

export interface InboxTask {
  id: string;
  title: string;
  priority: number;
  createdAt: number;
  position: number;
  pendingSync: boolean;
}

export function listInboxTasks(): Promise<InboxTask[]> {
  return invoke<InboxTask[]>("list_inbox_tasks");
}

export function createInboxTask(title: string): Promise<InboxTask> {
  return invoke<InboxTask>("create_inbox_task", { title });
}
