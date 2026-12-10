// Stands in for the native side while documentation screenshots are rendered.
// Every task, project, and address below is invented.
const scene = location.hash.slice(1);
const video = scene.startsWith("video-") ? scene.slice(6) : null;
if (scene === "tray" || scene === "trayupdate") window.__BUDDY_TRAY__ = true;
else if (scene === "reminder") window.__BUDDY_REMINDER__ = true;
else window.__BUDDY_CAPTURE__ = true;

const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const work = { project: "Work", projectColor: "#3b82f6" };
const home = { project: "Home", projectColor: "#16a34a" };
const base = { time: null, due: null, deadline: null, recurring: false, subtask: false, hasDescription: false, completed: false, project: null, projectColor: null, labels: [], estimate: null, priority: 4 };
const row = (id, title, offset, extra = {}) => {
  const date = offset === null ? null : day(offset);
  return { ...base, id, title, date, due: date ? date + (extra.time ? ` ${extra.time}` : "") : null, ...extra };
};
const suggestions = {
  projects: [
    { id: "p1", name: "Work", parentId: null, color: "#3b82f6" }, { id: "p3", name: "Design", parentId: "p1", color: "#8b5cf6" },
    { id: "p4", name: "Release 2.0", parentId: "p1", color: "#0891b2" }, { id: "p2", name: "Home", parentId: null, color: "#16a34a" },
    { id: "p5", name: "Family", parentId: null, color: "#ea580c" },
  ],
  labels: [{ id: "l1", name: "meeting", color: "#f59e0b" }, { id: "l2", name: "team", color: "#10b981" }, { id: "l3", name: "research", color: "#8b5cf6" }],
};
const counts = { projects: { p1: 9, p3: 7, p4: 3, p2: 6 }, labels: { l1: 2, l2: 3, l3: 1 } };
const timer = { taskId: "d", title: "Plan the sprint", startedAt: Date.now() - 1145000, plannedEndAt: null };
const planner = {
  today: day(0), plannedMinutes: 195, upcomingTotal: 5, inboxTotal: 3, inboxSections: [], suggestions, timer,
  earlier: [
    row("a", "Compare the hosting options and their running costs", -3, { ...work, priority: 1, estimate: 60, hasDescription: true, labels: [{ name: "research", color: "#8b5cf6" }] }),
    row("b", "Water the plants", -1, { ...home, recurring: true, priority: 2, estimate: 15 }),
  ],
  dueToday: [
    row("d", "Plan the sprint", 0, { ...work, time: "09:00", priority: 2, estimate: 45, subtasks: { done: 1, total: 3 }, labels: [{ name: "meeting", color: "#f59e0b" }, { name: "team", color: "#10b981" }] }),
    row("e", "Review the release notes", 0, { ...work, priority: 3, deadline: day(10), subtasks: { done: 4, total: 4 } }),
    row("c", "Book the train tickets", 0, { ...home, time: "17:30", estimate: 30 }),
  ],
  done: [row("f", "Reply to the vendor", 0, { ...work, completed: true })],
  upcoming: [
    row("g", "Draft the proposal", 1, { ...work, time: "10:00", estimate: 90, priority: 2 }),
    row("h", "Water the plants", 1, { ...home, recurring: true }),
    row("i", "Dentist appointment", 4, { ...home, time: "14:30" }),
    row("j", "Prepare the demo", 4, { ...work, deadline: day(12), labels: [{ name: "team", color: "#10b981" }] }),
    row("k", "Renew the domain", 20, work),
  ],
  inbox: [
    row("l", "Read the article about local-first software", null),
    row("m", "Idea: a weekly review checklist", null, { hasDescription: true, priority: 3 }),
    row("n", "Ask about the new keyboard", null),
  ],
};
const task = {
  id: "d", title: "Plan the sprint", descriptionEditable: true, bodyVersion: "1", completed: false,
  description: "## Agenda\n\n- Review what shipped\n- Choose the **next** goals\n- Assign owners\n\nNotes live right here, in Markdown.",
  due: `${day(0)} 09:00`, deadline: day(10), start: null, multiDay: false, priority: 2, projectId: "p1", labelIds: ["l1", "l2"], recurrence: null, subtask: false, assigneeId: null,
};
const trayRow = ({ id, title, priority, date, time, recurring, project, projectColor }) => ({ id, title, priority, date, time, recurring, project, projectColor });
const chips = (line) => [["due", "friday 10:00"], ["project", "#Work"], ["label", "@team"], ["priority", "p2"]]
  .filter(([, word]) => line.includes(word))
  .map(([kind, word]) => ({ kind, text: word, start: line.indexOf(word), end: line.indexOf(word) + word.length }));

// The calendar shows the week around today.
const monday = -((new Date().getDay() + 6) % 7);
const on = (id, title, offset, start, extra = {}) => ({ ...row(id, title, offset, { ...extra, time: start === null ? null : `${pad(Math.floor(start / 60))}:${pad(start % 60)}` }), day: day(offset), start, occurrence: day(offset) });
const w = (weekday) => monday + weekday;
const violet = { project: "Design", projectColor: "#8b5cf6" };
const event = (key, offset, title, start, end, calendarId, extra = {}) => ({ key, day: day(offset), start, end, title, location: null, calendarId, free: false, begins: `${day(offset)}`, ends: `${day(offset)}`, ...extra });
// The rest of the month, outside the week above.
const timed = (id, title, weekday, hour, estimate, extra) => on(id, title, w(weekday), hour === null ? null : hour * 60, { ...extra, estimate });
const later = [
  timed("m1", "Quarterly report", 8, 9, 240, work), timed("m2", "Budget review", 8, 15, 180, { ...work, priority: 2 }),
  timed("m3", "Reply to customers", 9, 9.5, 60, work), timed("m4", "Landing page copy", 10, 10, 120, violet),
  timed("m5", "Release notes", 11, 11, 60, work), timed("m6", "Groceries", 12, null, 45, home),
  timed("m7", "Plan the retro", 14, 14, 60, work), timed("m8", "Renew the domain", 15, null, 15, work),
  timed("m9", "Icon set", 16, 14, 150, violet), timed("m10", "Pay the rent", 18, 10, 15, home),
  timed("m11", "Year in review", 18, 14, 120, work), timed("m12", "Gifts", 23, 16, 120, home),
  timed("m13", "Close the books", 28, 9, 540, { ...work, priority: 1 }),
  { ...timed("m0", "Send the invoices", -4, 10, 45, work), completed: true },
];
const weekly = [7, 8, 9, 10, 11, 14, 15, 16, 17, 18].map((weekday) => timed("s", "Study", weekday, 18, 45, { ...home, recurring: true }));
const meetings = [7, 14, 21].map((weekday) => event(`s${weekday}`, w(weekday), "Weekly sync", 540, 600, "c1"))
  .concat(event("m8", w(8), "Interview", 840, 900, "c1"), event("m11", w(11), "Team lunch", 750, 840, "c2"), event("m25", w(25), "Holiday", null, null, "c2"));
// Tasks over several days: `offset` is the last one.
const over = (id, title, first, last, extra) => ({ ...on(id, title, w(last), null, extra), first: day(w(first)), starts: day(w(first)) });
const spans = [over("v1", "Design conference", 1, 3, violet), over("v2", "Move to the new flat", 4, 8, home), over("v3", "Annual report", 16, 18, work)];
const dueBy = (id, title, weekday, extra) => ({ ...on(id, title, w(weekday), null, extra), deadline: day(w(weekday)), due: null });
const deadlines = [dueBy("dl1", "Send the invoice", 2, work), dueBy("dl2", "File the tax form", 4, home), dueBy("dl3", "Renew the passport", 21, home), dueBy("dl4", "Book the venue", 24, violet)];
const calendarData = (from, to) => ({
  from, to,
  tasks: [
    on("w1", "Write the proposal", w(0), 630, { ...work, priority: 1, estimate: 90, completed: true }),
    on("w2", "Migrate the database", w(1), 540, { ...work, priority: 2, estimate: 120, completed: w(1) < 0 }),
    on("w3", "Review pull requests", w(1), 900, { ...work, priority: 3, estimate: 90 }),
    on("w4", "Reply to customers", w(2), 570, { ...work, priority: 3, estimate: 60 }),
    on("w5", "Design the landing page", w(2), 960, { ...violet, priority: 2, estimate: 120 }),
    on("w6", "Prepare the demo", w(3), 615, { ...work, priority: 2, estimate: 90 }),
    on("d", "Plan the sprint", 0, 540, { ...work, priority: 2, estimate: 45 }),
    on("a", "Compare the hosting options and their running costs", 0, 840, { ...work, priority: 1, estimate: 60, deadline: day(0), labels: [{ name: "research", color: "#8b5cf6" }] }),
    on("c", "Book the train tickets", 0, 1050, { ...home, estimate: 30 }),
    on("e", "Review the release notes", 0, null, { ...work, priority: 3 }),
    on("x1", "Call the bank about the card", 0, null, home),
    on("x2", "Groceries", w(5), null, home),
    on("x3", "Fix the bike", w(5), 600, { ...home, priority: 3, estimate: 60 }),
    on("x4", "Plan next week", w(6), null, { ...work, priority: 3 }),
    on("x5", "Back up the photos", w(6), null, home),
    on("x6", "Pack the bags", w(6), 1020, home),
    on("x7", "Water the plants", w(3), null, { ...home, priority: 2, recurring: true }),
    ...later,
  ].filter((entry) => entry.day >= from && entry.day <= to)
    .concat(spans.filter((entry) => entry.first <= to && entry.day >= from)),
  repeats: [on("s", "Study", 0, 1080, { ...home, recurring: true, estimate: 45 }), on("r", "Morning run", w(6), 510, { ...home, recurring: true, estimate: 45 }), ...weekly]
    .filter((entry) => entry.day >= from && entry.day <= to),
  events: [
    event("e1", w(0), "Conference", null, null, "c1"), event("e2", w(0), "Weekly sync", 540, 600, "c1"),
    event("e3", w(1), "Dentist", 780, 840, "c2"), event("e4", w(2), "Lunch and learn", 720, 780, "c1", { free: true }),
    event("e5", w(3), "Interview", 600, 660, "c1"), event("e6", 0, "Design review", 660, 720, "c1", { location: "Meeting room 2" }),
    event("e7", 0, "Release day", null, null, "c1"), event("e8", w(5), "Family visit", null, null, "c2"),
    event("e9", w(5), "Birthday party", 900, 1080, "c2"), event("e10", w(6), "Family visit", null, null, "c2"),
    ...meetings,
  ].filter((entry) => entry.day >= from && entry.day <= to),
  deadlines: deadlines.filter((entry) => entry.day >= from && entry.day <= to),
  calendars: [{ id: "c1", name: "Team", color: "#8b5cf6" }, { id: "c2", name: "Family", color: "#ea580c" }],
  eventsState: "ready", repeatsPartial: false, truncated: false,
});

// The project opened from the sidebar.
const designList = () => window.__design ??= ({
  kind: "project", id: "p3", open: 7, done: 3,
  groups: [
    { key: "none", name: "No section", later: false, rows: [
      row("pd1", "Collect references", 0, { estimate: 30, priority: 1 }),
      row("pd2", "Agree on the colour palette", null, { priority: 1 }),
    ] },
    { key: "s1", name: "Landing page", later: false, rows: [
      row("pd3", "Write the landing page copy", 4, { estimate: 120, priority: 1 }),
      row("pd4", "Design the pricing table", 6, { estimate: 90, priority: 1 }),
      row("pd5", "Review it on a phone", null, { estimate: 45, priority: 2, subtask: true, depth: 1 }),
    ] },
    { key: "s2", name: "Icons", later: false, rows: [row("pd6", "Draw the icon set", 11, { estimate: 150 })] },
    { key: "later", name: "Later", later: true, rows: [row("pd7", "Try a dark theme", null)] },
  ],
});

// Undated tasks, by project.
const anytimeList = () => {
  const free = (id, title, extra) => row(id, title, null, extra);
  const group = (key, name, rows) => ({ key, name, later: false, rows });
  return { kind: "anytime", id: "", open: 14, done: 0, groups: [
    group("none", "Inbox", planner.inbox),
    group("p1", "Work", [free("an1", "Tidy up the shared folder", { estimate: 30 }), free("an2", "Plan the autumn garden", { priority: 1, estimate: 60 })]),
    group("p2", "Home", ["Fix the shelf", "Sort the photos", "Compare internet plans", "Label the moving boxes", "Find a new recipe", "Repair the lamp", "Donate old books", "Clean the balcony", "Update the insurance"].map((title, index) => free(`an${index + 3}`, title))),
  ] };
};

// Three workspaces: Personal (the default), Work, and Family.
const WORKSPACES = [
  { id: "w1", name: "Personal", color: "#2563eb", default: true, calendar: true, timeTracking: true, inbox: 3, today: 1 },
  { id: "w2", name: "Work", color: "#8b5cf6", default: false, calendar: true, timeTracking: true, inbox: 0, today: 3 },
  { id: "w3", name: "Family", color: "#16a34a", default: false, calendar: true, timeTracking: true, inbox: 1, today: 2 },
];
const spaceOf = { Work: "w2", Design: "w2", "Release 2.0": "w2", Home: "w3", Family: "w3" };
if (scene === "project" || scene === "clip-reorder" || scene === "clip-activity") localStorage.setItem("buddy.sidebar", JSON.stringify({ favourites: ["project:p1", "label:l1"] }));
if (scene === "workspaces") localStorage.setItem("buddy.workspace", "w2");
if (scene === "everywhere") localStorage.setItem("buddy.workspace", "all");
const inSpaces = (data, wanted) => {
  if (scene !== "workspaces" && scene !== "everywhere") return { ...data, workspaces: [], workspace: "" };
  const chosen = wanted === "all" || WORKSPACES.some((entry) => entry.id === wanted) ? wanted : "w1";
  const mark = (rows) => rows.map((item) => ({ ...item, workspace: spaceOf[item.project] ?? null }));
  const keep = (rows) => (chosen === "all" ? rows : rows.filter((item) => (spaceOf[item.project] ?? "w1") === chosen));
  const sections = Object.fromEntries(["earlier", "dueToday", "done", "upcoming", "inbox"].map((key) => [key, keep(mark(data[key]))]));
  const projects = chosen === "all" ? data.suggestions.projects : data.suggestions.projects.filter((entry) => (spaceOf[entry.name] ?? "w1") === chosen);
  return { ...data, ...sections, suggestions: { ...data.suggestions, projects }, workspaces: WORKSPACES, workspace: chosen };
};

let asked = false;
let dailyToday = scene === "dailynote"
  ? { id: "daily-1", title: "Daily", files: [{ id: "f1", name: "launch-brief.pdf", size: 183000, drawing: false }, { id: "f2", name: "wireframe.png", size: 412000, drawing: false }],
      text: "- 09:05 Plan the launch week\n- 10:40 Call with Ana: ship the video on Wednesday\n- 11:15 Idea: one shortcut for notes, another for tasks\n- 14:30 Brief from the team\n  Attached: launch-brief.pdf\n- 16:10 Draft the post for the release" }
  : { id: null, title: "Daily", text: "", files: [] };
const lists = () => [planner.earlier, planner.dueToday, planner.done, planner.upcoming, planner.inbox];
const find = (id) => lists().flat().find((entry) => entry.id === id);
const take = (id) => lists().forEach((list) => { const at = list.findIndex((entry) => entry.id === id); if (at >= 0) list.splice(at, 1); });
const taskFor = (id) => {
  const found = find(id);
  if (!found || id === task.id) return structuredClone(task);
  return { ...task, id, title: found.title, recurrence: found.recurrence ?? null, assigneeId: found.assigneeId ?? null, description: "", due: found.due, deadline: found.deadline, start: found.start ?? null, multiDay: found.multiDay ?? false, priority: found.priority, projectId: found.project === "Home" ? "p2" : found.project ? "p1" : null, labelIds: [] };
};
const complete = (id, completed) => {
  const found = find(id);
  if (found && completed) { take(id); planner.done.push({ ...found, completed: true }); }
  return { ...taskFor(id), completed };
};
const update = (id, change) => {
  const found = find(id);
  if (change?.field === "repeat") {
    const rule = change.value === null ? null : change.value.toLowerCase();
    if (!found || id === task.id) task.recurrence = rule;
    else found.recurrence = rule;
  }
  if (change?.field === "assignee") { if (!found || id === task.id) task.assigneeId = change.id; else found.assigneeId = change.id; }
  if (found && change?.field === "priority") found.priority = change.value;
  if (found && change?.field === "project") {
    const project = suggestions.projects.find((entry) => entry.id === change.id);
    found.project = project?.name ?? null;
    found.projectColor = project?.color ?? null;
  }
  if (found && change?.field === "dueDate") {
    take(id);
    planner.upcoming.unshift({ ...found, date: day(3), due: day(3) });
  }
  return taskFor(id);
};
// Notes with invented data.
  const written = new Map();
function demoNotes() {
  const ago = (days) => Date.now() - days * 86400000;
  const iso = (days) => new Date(ago(days) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const note = (id, title, days, text) => ({ id, title, text, projectId: id === "n2" ? "p1" : null, labels: id === "n2" ? ["l1", "l2"] : [], workspaceId: null, createdAt: ago(days), day: id === "n1" || id === "n3" ? iso(days) : null });
  return [
    note("n1", "Planning for the week", 0, "## This week\n\nReview the **scope** of the site and close the delivery date. Handy command: `ot task show`\n\n- [ ] Send the summary to the team\n- [ ] Update the service map\n- [x] Book Thursday's meeting\n\n> [!note]\n> The attachment should open ==directly==.[^1]\n\n| Page | Owner |\n| --- | --- |\n| Pricing | Ana |\n\n[^1]: Agreed on Thursday.\n\n---\n\n- Colour palette\n- Pricing table"),
    note("n2", "Meeting: landing page", 3, "Agreed on a shorter headline and one call to action."),
    scene.startsWith("clip-") ? note("n3", "Thursday", 5, "## Thursday\n\n- Called the printer: proofs on Monday\n- Pricing table ==approved==\n\n- [x] Send the minutes") : note("n3", "Wi-Fi", 5, "- network: home\n- the password is on the fridge"),
    note("n4", "Books to read", 40, "A short list for the winter."),
  ];
}

// Habits with invented data, on the pictures' own date.
function habitBoard() {
  const iso = (back) => { const day = new Date(); day.setDate(day.getDate() - back); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; };
  const habit = (id, title, extra) => ({ id, title, unit: "", projectId: null, amount: null, step: null, todayAmount: null, current: iso(0), pending: true, target: null, period: null, kept: 0,
    days: [0, 1, 2, 3, 4].map((back) => ({ date: iso(back), state: back === 0 ? "pending" : back === 3 ? "missed" : "done", amount: null })), ...extra });
  return { today: iso(0), more: 0, habits: [
    habit("h1", "Drink water", { amount: 8, step: 1, todayAmount: 3, unit: "glasses" }),
    habit("h2", "Read ten pages", {}),
    habit("h3", "Run", { target: 3, period: "week", kept: 2 }),
    habit("h4", "Stretch", { current: iso(-1), pending: true, days: [{ date: iso(0), state: "done", amount: null }] }),
  ] };
}

const page = { "clip-notes": "planner", "clip-days": "planner", "clip-drawing": "planner", "clip-window": "settings", "clip-task": "planner", "clip-mention": "planner", "clip-reorder": "planner", "clip-trash": "planner", "clip-repeat": "planner", "clip-manual": "planner", "clip-bell": "planner", "clip-activity": "planner", "clip-search": "planner", "clip-links": "planner", "clip-slash": "planner", "clip-assign": "planner", "clip-tokens": "settings", "clip-files": "planner", notes: "planner", drawing: "planner", "notes-split": "planner", habits: "planner", workspaces: "planner", everywhere: "planner", anytime: "planner", agenda: "planner", project: "planner", quarter: "planner", plan: "planner", inboxplan: "planner", month: "planner", week: "planner", day: "planner", "video-planner": "planner", "video-edit": "planner", today: "planner", upcoming: "planner", task: "planner", keys: "planner", settings: "settings", whatsnew: "settings", connect: "account" }[scene] ?? null;

// A clip keeps showing as completed what it completed.
const completed = new Set();
const keepCompleted = (data) => {
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (completed.has(value.id)) value.completed = true;
    Object.values(value).forEach(visit);
  };
  visit(data);
  return data;
};

window.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    switch (command) {
      case "take_requested_page": if (asked) return null; asked = true; return page;
      case "take_requested_task": return null;
      // Pictures keep a 24-hour clock whatever the capturing machine's locale.
      case "time_format": return "24h";
      case "habit_board": return habitBoard();
      case "trash_list": return window.__trash ??= { items: [
        { kind: "task", id: "t1", title: "Book the venue", deletedAt: Date.now() - 3 * 3600_000 },
        { kind: "note", id: "n1", title: "Meeting notes", deletedAt: Date.now() - 26 * 3600_000 },
        { kind: "task", id: "t2", title: "Old idea", deletedAt: Date.now() - 6 * 86400_000 }], more: 0 };
      case "trash_restore": case "trash_purge": window.__trash.items = window.__trash.items.filter((i) => i.id !== args.id); return null;
      case "trash_empty": { const count = window.__trash.items.length; window.__trash.items = []; return { count }; }
      case "list_notes": return { more: 0, notes: demoNotes().map(({ text, ...note }) => ({ ...note, excerpt: text })) };
      case "look_up": return { tasks: [{ id: "t-review", title: "Review the release notes and compare every option for the new database host", completed: false, priority: 1, projectId: "work" }, { id: "t-bank", title: "Call the bank about the card", completed: false, priority: 4, projectId: null }], notes: [{ id: "n2", title: "Meeting: landing page", snippet: null }, { id: "n3", title: "Thursday", snippet: "Called the printer: proofs on Monday" }] };
      case "linked_notes": return [{ id: "n2", title: "Meeting: landing page" }];
      case "reach_task": return null;
      case "peek_note": return { title: "Thursday", text: "## Calls\n- [x] Printer: proofs on Monday\n- [ ] Send the **final** file\n- Ask about paper\n\nSecond page of notes\nA seventh line\nAn eighth line" };
      case "transcribe_voice": return "Call Ana tomorrow at 9 #Home";
      case "append_text": return null;
      case "read_dropped_file": return new ArrayBuffer(8);
      case "attach_note_file": { const added = (window.__added ??= []); added.push({ id: "att-" + added.length, name: ["Floor plan.pdf", "Moodboard.png", "Budget.xlsx"][added.length % 3], size: 91000 + added.length * 40000, drawing: false }); return added.at(-1).id; }
      case "place_item": {
        const groups = window.__design?.groups ?? [];
        const moved = groups.find((g) => g.key === args.id);
        if (moved && args.kind === "section") {
          groups.splice(groups.indexOf(moved), 1);
          const at = args.next ? groups.findIndex((g) => g.key === args.next) : groups.findIndex((g) => g.key === args.previous) + 1;
          groups.splice(at, 0, moved);
        }
        return { from: 1, to: 2 };
      } case "restore_item": return true;
      case "list_api_tokens": return [
        { id: "k1", name: "Buddy on this Mac", scope: "full", createdAt: Date.now() - 9e8, lastUsedAt: Date.now() - 20e3, current: true },
        { id: "k2", name: "desk-assistant", scope: "agent", createdAt: Date.now() - 5e8, lastUsedAt: Date.now() - 3 * 3600e3, current: false },
        { id: "k3", name: "Home Assistant", scope: "read", createdAt: Date.now() - 2e9, lastUsedAt: null, current: false }];
      case "revoke_api_token": return null;
      case "project_activity": return { more: true, events: [
        { at: Date.now() - 600e3, text: "Amy Lee completed “Send the final file”", lines: ["Completed"] },
        { at: Date.now() - 3600e3, text: "You commented on “Review the release notes”", lines: [] },
        { at: Date.now() - 86400e3, text: "Raj Patel rescheduled “Plan the sprint”", lines: ["Due: 2026-12-08 → 2026-12-11"] }] };
      case "task_activity": return { more: false, events: [{ at: Date.now() - 1800e3, text: "Amy Lee commented on", lines: [] }, { at: Date.now() - 7200e3, text: "You edited", lines: ["Priority: 4 → 2"] }] };
      case "place_task": {
        // A clip sees the move it makes.
        const groups = window.__design?.groups ?? [];
        const from = groups.find((g) => g.rows.some((r) => r.id === args.taskId));
        const moved = from?.rows.find((r) => r.id === args.taskId);
        if (moved) {
          from.rows = from.rows.filter((r) => r !== moved);
          const into = groups.find((g) => g.rows.some((r) => r.id === args.next)) ?? groups.find((g) => g.rows.some((r) => r.id === args.previous));
          if (into) {
            const at = args.next ? into.rows.findIndex((r) => r.id === args.next) : into.rows.findIndex((r) => r.id === args.previous) + 1;
            into.rows.splice(at, 0, moved);
          } else from.rows.push(moved);
        }
        return { from: 1, to: 2 };
      }
      case "restore_position": return true;
      case "task_people": return [{ id: "me", name: "Gil", you: true }, { id: "amy", name: "Amy Lee", you: false }, { id: "raj", name: "Raj Patel", you: false }];
      case "note_to_task": case "undo_note_to_task": case "file_note": case "rename_note": case "trash_note": case "restore_note": return null;
      case "add_note": return "n1";
      case "read_note": return { ...demoNotes().find((note) => note.id === args.noteId), ...written.get(args.noteId), version: "1:demo", locked: null };
      case "save_note": written.set(args.noteId, { text: args.text }); return { applied: true, version: "2:demo" };
      case "note_attachments": return args.noteId === "n1" ? [{ id: "a1", name: "Site map.excalidraw.png", size: 24576, drawing: true }, { id: "a2", name: "Brief.pdf", size: 183000, drawing: false }, ...(window.__added ?? [])] : [];
      case "capture_account_connected": return scene !== "connect";
      case "capture_suggestions": return structuredClone(suggestions);
      case "capture_timer": return null;
      case "preview_quick_add": return { title: "Prepare the demo", chips: chips(args.line), fields: {}, unmatched: [] };
      case "subtasks": return { done: 1, total: 3, items: [
        { id: "s1", title: "Read the changelog", completed: true, due: null },
        { id: "s2", title: "Compare every option", completed: false, due: null },
        { id: "s3", title: "Write the summary for the team", completed: false, due: null }] };
      case "add_subtask": return { id: "s9", title: args.title, completed: false, due: null };
      case "delete_task": return { count: 2 };
      case "restore_task": return null;
      case "task_reminders": return [
        { id: "r1", kind: "relative", offsetMinutes: -30, fireAt: Date.now() + 3600e3, editable: true },
        { id: "r2", kind: "absolute", offsetMinutes: null, fireAt: Date.now() + 86400e3, editable: true },
        { id: "r3", kind: "arrive", offsetMinutes: null, fireAt: null, editable: false }];
      case "add_reminder": case "change_reminder": case "remove_reminder": return null;
      case "task_comments": return [
        { id: "c1", parentId: null, authorId: "amy", body: "Whole or skimmed? @Raj Patel, let's decide before Friday.", mine: false, createdAt: Date.now() - 7200e3, edited: false, reactions: [{ name: "thumbs_up", count: 2, mine: true }, { name: "eyes", count: 1, mine: false }] },
        { id: "c2", parentId: "c1", authorId: "me", body: "Whole. I will compare the costs tonight.", mine: true, createdAt: Date.now() - 3600e3, edited: true, reactions: [] }];
      case "add_comment": case "edit_comment": case "delete_comment": case "set_reactions": return null;
      case "note_history": return { more: false, entries: [
        { at: Date.now() - 3600e3, who: "You", lines: ["Description changed"] },
        { at: Date.now() - 172800e3, who: "A teammate", lines: ["Title: Meeting notes → Meeting: landing page"] }] };
      case "task_history": return { more: true, entries: [
        { at: Date.now() - 600e3, who: "You", lines: ["Due: 2026-12-09 → 2026-12-10 09:00"] },
        { at: Date.now() - 7200e3, who: "A teammate", lines: ["Priority: 4 → 1", "Description changed"] },
        { at: Date.now() - 86400e3, who: "An assistant", lines: ["Completed"] }] };
      case "time_entries": return { minutes: 105, entries: [
        { id: "t1", startedAt: Date.now() - 3 * 3600e3, endedAt: Date.now() - 2 * 3600e3, note: "Compared costs" },
        { id: "t2", startedAt: Date.now() - 30 * 3600e3, endedAt: Date.now() - 29.25 * 3600e3, note: null }] };
      case "edit_time_entry": case "delete_time_entry": case "restore_time_entry": return null;
      case "list_notifications": return { unread: 2, items: [
        { id: "n1", text: "Bob assigned “Plan the sprint” to you", detail: "Work", taskId: "d", at: Date.now() - 1800e3, read: false },
        { id: "n2", text: "Ana mentioned you in “Review the release notes”", detail: "Can you check the deadline?", taskId: "e", at: Date.now() - 7200e3, read: false },
        { id: "n3", text: "You were invited to join a project", detail: null, taskId: null, at: Date.now() - 86400e3, read: true }] };
      case "mark_notification_read": return null;
      case "server_status": return { status: "ok", version: "v1.17.2", milliseconds: 84 };
      case "unplan_task": return { applied: true, task: { ...taskFor(args.taskId), due: null } };
      case "get_planner_window": return false;
      case "whats_new_due": return scene === "whatsnew";
      case "set_planner_window": return args.enabled;
      case "planner_load": return keepCompleted(structuredClone(inSpaces({ ...planner, counts, schedule: calendarData(day(0), day(0)), list: args?.list ? (args.list.kind === "anytime" ? anytimeList() : designList()) : null, calendar: args?.from ? calendarData(args.from, args.to) : null }, args?.workspace)));
      case "move_task": return { applied: true, task: { ...taskFor(args.taskId), due: args.date ?? args.expectedDue } };
      case "change_date": return { applied: true, record: { id: "record", due: args.date }, seriesDue: null };
      case "reopen_date": return null;
      case "get_task": return taskFor(args.taskId);
      case "create_quick_add": return { id: "z", title: "Prepare the demo", warnings: [] };
      case "set_task_completed": if (scene.startsWith("clip-")) completed.add(args.taskId); return { applied: true, task: complete(args.taskId, args.completed ?? true) };
      case "update_task": return update(args.taskId, args.change ?? args.edit);
      case "task_timer": return true;
      case "load_search_index": return 42;
      case "search_tasks": return [
        { id: "j", title: "Prepare the demo", completed: false, due: day(4), priority: 4, projectId: "p1" },
        { id: "o", title: "Record a short demo video", completed: false, due: day(6), priority: 2, projectId: "p1" },
        { id: "q", title: "Send the demo link to the team", completed: false, due: null, priority: 3, projectId: "p1" },
      ];
      case "get_account_status": return { serverOrigin: "https://todo.example.com", scope: "full", encrypted: false };
      case "get_saved_server_url": return "";
      case "get_capture_shortcut": return navigator.platform.includes("Mac") ? "shift+super+Space" : "shift+control+Space";
      case "get_show_main_shortcut": return "alt+super+KeyO";
      case "get_note_shortcut": return "alt+super+Space";
      case "get_daily_shortcut": return "alt+super+KeyJ";
      case "return_to_planner_window": return false;
      case "create_note": return { id: "n-new", bodyVersion: "v1" };
      case "upload_attachment": return `srv-${Math.random().toString(36).slice(2, 8)}`;
      case "remove_note_file": window.__removed = [...(window.__removed ?? []), args.attachmentId]; return null;
      case "remove_daily_file": dailyToday.files = dailyToday.files.filter((file) => file.id !== args.attachmentId); return null;
      case "check_daily_files": return (args.ids ?? []).map((id) => ({ id, uploaded: true, size: 1 }));
      case "daily_note_for_files": dailyToday = dailyToday.id ? dailyToday : { id: "daily-1", title: `Daily · ${args.day}`, text: "", files: [] }; return structuredClone(dailyToday);
      case "daily_note": return structuredClone(dailyToday);
      case "add_daily_entry": {
        const entry = `- ${args.time} ${args.text}`;
        const named = [...args.text.matchAll(/!\[([^\]]*)\]\(attachment:/g)].map((found) => found[1]).concat((args.text.match(/Attached: (.*)$/m)?.[1] ?? "").split(", ").filter(Boolean));
        dailyToday = { id: "daily-1", title: `Daily · ${args.day}`, text: dailyToday.text ? `${dailyToday.text}\n${entry}` : entry, files: [...dailyToday.files, ...named.map((name, index) => ({ id: `f${dailyToday.files.length + index}`, name, size: 762000, drawing: false }))] };
        return structuredClone(dailyToday);
      }
      case "get_tray_refresh": return 5;
      case "get_search_completed": return false;
      case "get_link_target": return { prefersApp: true, appFound: true };
      case "get_update_status": return { current: "0.4.1-alpha.1", available: scene === "trayupdate" ? "0.7.0-alpha.1" : null, enabled: true, canInstall: true };
      case "get_timer_in_tray": case "get_reminders_enabled": return true;
      case "tray_panel_data": return {
        enabled: true, connected: true, failed: false, updated: "09:20", shortcut: "shift+super+Space", timer,
        overdue: planner.earlier.map(trayRow), today: planner.dueToday.map(trayRow),
        overdueTotal: planner.earlier.length, todayTotal: planner.dueToday.length,
      };
      case "reminder_data": return {
        waiting: 1,
        card: { id: "r1", title: "Book the train tickets", fireAt: new Date().setHours(17, 0, 0, 0), due: `${day(0)} 17:30`, priority: 2, recurring: false, project: "Home", projectColor: "#16a34a" },
      };
      default: return null;
    }
  },
};

// Offscreen views do not advance animations.
const settle = () => document.getAnimations().forEach((animation) => { try { animation.finish(); } catch { animation.cancel(); } });
setInterval(settle, 400);

const focused = () => (document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector("input:not([type=file]):not([disabled])") ?? document.body);
const type = (text) => {
  const field = focused();
  field.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
const press = (key) => focused().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
// A failed step is drawn on the picture, so it cannot go unnoticed.
window.addEventListener("unhandledrejection", (event) => window.dispatchEvent(new ErrorEvent("error", { message: String(event.reason) })));
window.addEventListener("error", (event) => {
  const note = document.createElement("pre");
  note.style.cssText = "position:fixed;left:0;bottom:0;margin:0;background:#fee;color:#900;font:11px monospace";
  note.textContent = String(event.message);
  document.documentElement.appendChild(note);
});
// Recordings: each step names the key it shows, then presses it.
const caption = (text) => {
  let note = document.getElementById("caption");
  if (!note) {
    note = document.createElement("div");
    note.id = "caption";
    note.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:9999;padding:9px 18px;border-radius:999px;background:#0f172aee;color:#fff;font:600 15px -apple-system,sans-serif;white-space:nowrap;box-shadow:0 6px 24px #0006";
    document.documentElement.appendChild(note);
  }
  note.textContent = text;
};
const chord = (key, extra = {}) => focused().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
async function record(name) {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const write = async (text, prefix = "") => {
    // Pickers and fields can take a moment to appear and take focus.
    for (let tries = 0; tries < 80 && document.activeElement?.tagName !== "INPUT"; tries += 1) await wait(100);
    for (let length = 1; length <= text.length; length += 1) {
      type(prefix + text.slice(0, length));
      await wait(70);
    }
  };
  const key = async (name, text, extra, pause = 1100) => { caption(text); await wait(450); chord(name, extra); await wait(pause); };
  if (name === "capture") {
    focused().focus();
    caption("Type a task in plain words"); await wait(900);
    await write("Prepare the demo friday 10:00 #Work @team p2"); await wait(1600);
    caption("Enter adds it to OpenTodo"); await wait(900);
    document.querySelector("form").requestSubmit(); await wait(1900);
  }
  if (name === "find") {
    focused().focus();
    caption("Type > to see the commands"); await wait(700);
    await write(">"); await wait(1500);
    caption(">f finds a task"); await write("f", ">"); await wait(700);
    chord("Enter"); await wait(900);
    await write("demo"); await wait(1800);
    await key("ArrowDown", "Arrows choose a result", {}, 900);
    await key("ArrowUp", "Arrows choose a result", {}, 1200);
  }
  if (name === "planner") {
    caption("The Planner, from the keyboard"); await wait(1400);
    await key("j", "j moves down");
    await key("j", "j moves down");
    await key("c", "c completes the task", {}, 1700);
    await key("g", "g then u: Upcoming", {}, 500); chord("u"); await wait(1700);
    await key("g", "g then i: Inbox", {}, 500); chord("i"); await wait(1700);
    await key("g", "g then t: Today", {}, 500); chord("t"); await wait(1400);
    await key("?", "? lists every key", {}, 2400);
  }
  if (name === "edit") {
    caption("Edit without the mouse"); await wait(1400);
    await key("3", "1–4 set the priority", {}, 1600);
    await key("m", "m moves it to a project");
    await write("hom"); await wait(900);
    await key("Enter", "Enter chooses", {}, 1700);
    await key("s", "s schedules it");
    await write("next monday"); await wait(900);
    await key("Enter", "Dates can be typed in words", {}, 1900);
    await key("Enter", "Enter opens a task", {}, 2400);
    await key("Escape", "Esc goes back", {}, 1500);
  }
}
if (video) setTimeout(() => record(video), 1600);
const steps = {
  quickadd: [() => type("Prepare the demo friday 10:00 #Work @team p2")],
  quicknote: [() => type("Landing page: lead with the shortcut")],
  dailynote: [],
  commands: [() => type(">")],
  search: [() => type(">f"), () => press("Enter"), () => type("demo")],
  note: [() => type(">n"), () => press("Enter"), () => type("Ideas for the retrospective")],
  upcoming: [() => press("g"), () => press("u")],
  project: [() => [...document.querySelectorAll(".side-row")].find((item) => item.textContent.startsWith("Design")).click()],
  task: [() => press("Enter")],
  keys: [() => press("?")],
  anytime: [() => press("g"), () => press("n")],
    habits: [() => press("g"), () => press("h")],
    notes: [() => press("g"), () => press("e")],
    drawing: [() => press("g"), () => press("e"), function open() {
      const button = document.querySelector(".notes-draw:not(:disabled)");
      if (button) button.click(); else setTimeout(open, 100);
    }],
    "notes-split": [() => press("g"), () => press("e"), () => press("c"), () => press("s")],
  workspaces: [() => press("g"), () => chord("W", { shiftKey: true })],
  agenda: [() => press("g"), () => chord("A", { shiftKey: true })],
  week: [() => press("g"), () => press("w")],
  month: [() => press("g"), () => press("m")],
  plan: [() => press("g"), () => chord("C", { shiftKey: true })],
  quarter: [() => press("g"), () => press("q"), () => press("ArrowRight"), () => press("ArrowRight"), () => press("ArrowRight")],
  inboxplan: [() => press("g"), () => chord("C", { shiftKey: true }), () => press("l"), () => press("ArrowRight"), () => press("ArrowRight")],
  day: [() => press("g"), () => press("d"), () => press("ArrowUp"), () => press("ArrowUp"), () => press("ArrowUp")],
}[scene] ?? [];
window.__buddyCaptureMode = { quicknote: "note", dailynote: "daily" }[scene] ?? "";
setTimeout(() => window.dispatchEvent(new Event("buddy-for-opentodo-activate-capture")), 200);
steps.forEach((step, index) => setTimeout(step, 1000 + index * 700));
