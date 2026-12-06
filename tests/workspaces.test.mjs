import assert from "node:assert/strict";
import test from "node:test";
import { chordStep, GO_TO } from "../src/components/shortcuts.ts";
import { PALETTE_COMMANDS } from "../src/components/commands.ts";
import { allowedInAll, faceLetter, inboxNotice, workspaceOf } from "../src/components/workspaceModel.ts";

const list = [
  { id: "p", name: "Personal", default: true },
  { id: "f", name: "Family", default: false },
];
const info = list.map((entry) => ({ ...entry, color: null, calendar: true, timeTracking: true, inbox: 0, today: 0 }));

test("g then W switches workspace while g then w stays the week", () => {
  assert.equal(chordStep(true, { key: "W" }).to, "workspaces");
  assert.equal(chordStep(true, { key: "w" }).to, "week");
  assert.equal(GO_TO.filter((item) => item.key === "W").length, 1);
});

test("Quick Add lists the workspace switch with the go-to commands", () => {
  const found = PALETTE_COMMANDS.filter((command) => command.alias === "gh");
  assert.deepEqual(found.map((command) => command.id), ["workspaces"]);
});

test("All workspaces keeps the views that look across them", () => {
  for (const view of ["today", "upcoming", "agenda", "week", "plan"]) assert.equal(allowedInAll(view), true, view);
  for (const view of ["inbox", "anytime", "list"]) assert.equal(allowedInAll(view), false, view);
});

test("a task without a project is said to go to the default workspace's Inbox", () => {
  assert.equal(inboxNotice({ chosen: "f", list }), "To Personal's Inbox");
  assert.equal(inboxNotice({ chosen: "p", list }), null);
  assert.equal(inboxNotice({ chosen: "all", list }), null);
  assert.equal(inboxNotice({ chosen: "", list }), null);
  assert.equal(inboxNotice({ chosen: "f", list: list.slice(0, 1) }), null);
  assert.equal(inboxNotice(null), null);
});

test("a row naming no workspace belongs to the default one", () => {
  assert.equal(workspaceOf(info, null)?.name, "Personal");
  assert.equal(workspaceOf(info, "f")?.name, "Family");
  assert.equal(workspaceOf(info, "gone"), undefined);
  assert.equal(faceLetter("  family"), "F");
  assert.equal(faceLetter(""), "?");
});
