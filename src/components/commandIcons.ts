import type { CommandId } from "./markdownCommands";

type Icon = { path: string } | { text: string };

/** One drawing per choice, on a 20 by 20 grid, shared by the bar and the menus. */
export const ICONS: Record<CommandId | "drawing" | "more" | "note" | "task" | "project", Icon> = {
  h1: { text: "H1" },
  h2: { text: "H2" },
  h3: { text: "H3" },
  check: { path: "M5 3.5h10A1.5 1.5 0 0 1 16.5 5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.500 15V5A1.500 1.500 0 0 1 5 3.500zM7 10l2.200 2.200L13.500 8" },
  bullet: { path: "M8 5h9M8 10h9M8 15h9M3.500 5h.01M3.500 10h.01M3.500 15h.01" },
  number: { path: "M9 5h8M9 10h8M9 15h8M3.500 4l1-.5V7M3 13c.5-1 2.500-1 2.300.3L3 16h2.500" },
  table: { path: "M3 4.500h14v11H3zM3 8.500h14M3 12h14M10 8.500v7" },
  quote: { path: "M4 4v12M8 6.500h8M8 10h8M8 13.500h5" },
  callout: { path: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 6.500v4M10 13.500h.01" },
  codeblock: { path: "M3 4h14v12H3zM8 8l-2 2 2 2M12 8l2 2-2 2" },
  note: { path: "M5 3h7l3 3v11H5zM12 3v3h3M8 10h4M8 13h4" },
  task: { path: "M4 4h12v12H4zM7 10l2 2 4-4" },
  project: { path: "M3 6a1.5 1.5 0 0 1 1.5-1.5h3.300l1.700 2h6A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5Z" },
  divider: { path: "M3 10h14" },
  link: { path: "M8.500 11.500l3-3M9.500 6l1.300-1.300a3.200 3.200 0 0 1 4.500 4.500L14 10.500M10.500 14l-1.300 1.300a3.200 3.200 0 0 1-4.500-4.500L6 9.500" },
  bold: { path: "M6 4h5a3 3 0 0 1 0 6H6zM6 10h5.500a3 3 0 0 1 0 6H6z" },
  italic: { path: "M13 4H9M11 16H7M11.500 4l-3 12" },
  strike: { path: "M4 10h12M13.500 6.300C13 4.900 11.700 4 10 4 8 4 6.600 5.100 6.600 6.800M6.400 13.600C6.900 15.100 8.300 16 10 16c2.100 0 3.600-1.100 3.600-2.900" },
  highlight: { path: "M12.500 3.500l4 4-7 7h-4v-4zM4 17.500h12" },
  code: { path: "M7.500 6l-4 4 4 4M12.500 6l4 4-4 4" },
  footnote: { path: "M4 6h7M7.500 6v10M14 4.500l1.500-1V9" },
  date: { path: "M4 5h12v11.500H4zM4 8.500h12M7 3v3M13 3v3" },
  drawing: { path: "M4 16l1-4 8.500-8.500 3 3L8 15zM11.500 5.500l3 3" },
  more: { path: "M5 10h.01M10 10h.01M15 10h.01" },
};
