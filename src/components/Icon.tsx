export type IconName =
  | "workspace" | "search" | "add" | "inbox" | "today" | "upcoming" | "next" | "waiting"
  | "calendar" | "anytime" | "someday" | "focus" | "more" | "folder" | "label" | "schedule"
  | "notifications" | "messages" | "sync" | "sidebar" | "filter" | "display" | "help" | "priority" | "chevron" | "close" | "check" | "restore";

const paths: Record<IconName, string> = {
  workspace: "M4 5.5 12 2l8 3.5v13L12 22l-8-3.5z M4 5.5l8 3.5 8-3.5 M12 9v13",
  search: "M20 20l-4.5-4.5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
  add: "M12 5v14 M5 12h14",
  inbox: "M4 4h16l2 11h-6l-2 3h-4l-2-3H2z M2 15h6l2 3h4l2-3h6",
  today: "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h3 M8 17h3",
  upcoming: "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M9 14l2 2 4-4",
  next: "M5 12h13 M13 6l6 6-6 6",
  waiting: "M6 3h12 M6 21h12 M8 3v4l4 5-4 5v4 M16 3v4l-4 5 4 5v4",
  calendar: "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 M14 14h2 M8 17h2",
  anytime: "M12 3 3 8l9 5 9-5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  someday: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5",
  focus: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M18.4 5.6l-2.1 2.1 M7.7 16.3l-2.1 2.1 M12 8v4l3 2",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  folder: "M3 6h7l2 2h9v11H3z M3 9h18",
  label: "M3 12V4h8l10 10-7 7z M7.5 7.5h.01",
  schedule: "M12 8v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  notifications: "M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  messages: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z",
  sync: "M20 7v5h-5 M4 17v-5h5 M6 9a7 7 0 0 1 11.5-2L20 12 M4 12l2.5 5a7 7 0 0 0 11.5-2",
  sidebar: "M4 4h16v16H4z M9 4v16 M14 9l-3 3 3 3",
  filter: "M4 6h16 M7 12h10 M10 18h4",
  display: "M4 5h16v14H4z M8 9h8 M8 13h5",
  help: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 5 M12 18h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  priority: "M5 21V4 M5 4c5-4 9 4 14 0v11c-5 4-9-4-14 0",
  chevron: "m7 10 5 5 5-5",
  close: "m18 6-12 12M6 6l12 12",
  check: "m5 12 4 4L19 6",
  restore: "M9 14 4 9l5-5 M4 9h11a5 5 0 1 1-5 5",
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
