# Planner and tasks

[User guide](README.md) · Next: [Keyboard](keyboard.md)

Open the Planner with `>p` in Quick Add, or **Open Planner** in the tray menu. It grows out of the Quick Add window; drag it where you like. **Esc** returns to Quick Add.

### As its own window

In **Settings**, **Open the Planner as → Window** gives the Planner an ordinary window: minimise it, maximise it, resize it, and leave it open beside other programs, which is the better choice for writing notes and drawing. It does not stay on top or close when you click elsewhere. **q**, search, and Settings still open the floating window over it, and **Esc** does not leave the Planner. With this choice, the window also opens when Buddy starts and when you open Buddy again while it is running, for example from its icon in the Dock, the Start menu, or the applications list.

Buddy remembers the window's size and place. Closing it with a drawing or text not yet saved asks first, and so do **Quit** in the tray menu and **⌘Q**; logging out or shutting down the computer does not wait for the question.

<img src="images/today.png" alt="The Today view" width="860">

**Search** in the sidebar, or **⌘ K** (**Ctrl + K** on Windows and Linux), finds tasks, notes by their title and text, projects, and labels. Move with the arrows, **Enter** opens, and **Esc** closes. Completed tasks appear only if **Settings** shows them in search. It searches the chosen workspace; **All workspaces** searches tasks. While you write in a note, **⌘ K** adds a link instead.

## Views

| View | Keys | Shows |
| --- | --- | --- |
| Today | `g t` | Overdue tasks, today's tasks, and what you finished today |
| Upcoming | `g u` | What is ahead, grouped by day |
| Inbox | `g i` | Tasks without a project |
| Anytime | `g n` | [Tasks with no date](#anytime) |
| Habits | `g h` | [Today's progress of your habits](#habits) |
| Notes | `g e` | [Your notes, to read and edit](#notes) |
| Calendar | `g d`, `g w`, `g m`, `g q`, `g ⇧C` | A [day, week, month, quarter, or the coming days](#calendar) |

<img src="images/upcoming.png" alt="The Upcoming view grouped by day" width="860">

With sections in your Inbox (OpenTodo 1.17), **Inbox** groups its tasks by them, those without one first; folding works as in a project. Inbox sections are made in OpenTodo; **Rename** on a heading renames one.

**Move all to today** reschedules overdue tasks at once. Repeating tasks are left alone, so their rule is not disturbed.

The list is read when you open it, kept in memory, and released when you close it. Very large lists are cut to keep the window light; the full list is always in OpenTodo.

Completing a habit that counts an amount, such as 8 glasses a day, adds its step to today, as OpenTodo does, and says how far you are. Buddy has no Undo for that; correct it under [Habits](#habits).

## Workspaces

An account with two or more workspaces shows a switcher at the top of the sidebar: `g` `⇧W`, or `>gh` in Quick Add, opens it. It lists **All workspaces** and each workspace with its Inbox and Today counts. The lists, counts, projects, labels, Agenda, and Calendar then show only the chosen workspace, and Buddy remembers the choice on this computer.

**All workspaces** offers Today, Upcoming, and the Calendar, with each task's workspace picture before its project. A workspace that has switched off Calendar or Time tracking hides them here too.

<img src="images/workspaces.png" alt="The workspace switcher open above Today" width="860">

Quick Add cannot choose a workspace: a task added without a project goes to the Inbox of your default workspace, which Quick Add says when another workspace is in view. Add it with `#project` and it follows the project.

<img src="images/everywhere.png" alt="Today in All workspaces, each task marked with its workspace" width="860">

## Anytime

`g` `n`, or `>gn` in Quick Add, lists the open tasks with no do date, deadline, start date, or time sector, by project, the Inbox first. Tasks assigned to someone else, and subtasks of a parked or deferred task, stay out. A long project shows its first five; **Show more**, or `+` on one of its rows, shows the rest. `s` gives a task a date and it leaves the list.

<img src="images/anytime.png" alt="Anytime: tasks without a date, grouped by project" width="860">

## Habits

**Habits** (**g h**) lists your habits with where each one stands today. Press **c**, or its circle, to check one in; a habit counted by amount adds its step. **Enter** opens a habit to add another amount to today and to correct the last 14 days: done, skipped, or cleared, or the total of an amount. A repeating date that moved on does not come back when you clear a day. Habits are made, changed, and reviewed in OpenTodo.

<img src="images/habits.png" alt="The Habits screen with today's progress of four habits" width="860">

## Notes

**Notes** (**g e**, as in the web) lists your standalone notes, newest created first, with the first words of each, and shows the selected one. Move with **j** and **k** (or the arrow keys), scroll with **Space**, press **Enter** to write in the note with the cursor after the last line and **Esc** to go back to the list, and press **⌘ O** to open it in OpenTodo. Buddy reads a note when it is shown and keeps no copy.

**Edit** (**e**), **Split** (**s**), and **Preview** (**p**) choose how the note is shown, and Buddy remembers the choice. Split shows the Markdown beside the result. **⌘ S**, **Esc**, or leaving the text saves it. If the note changed elsewhere in the meantime, nothing is overwritten: Buddy keeps your text and offers to copy or discard it. The title, project, and labels are changed in OpenTodo, and a note longer than 20,000 characters, or with text added to it that OpenTodo has not merged yet, can only be read here. Text not saved is kept in memory only.

<img src="images/notes-split.png" alt="A note in Split view, the Markdown beside the result" width="860"> Notes are not offered under All workspaces.

Headings, lists, check lists, quotes, rules, bold, italic, code, tables, and attached pictures (PNG, JPEG, GIF, or WebP up to 10 MB) are drawn. So are `==highlight==`, footnotes (`[^1]`), and callouts (a quote starting with `[!note]`, `[!info]`, `[!tip]`, `[!important]`, `[!warning]`, or `[!caution]`); the web app shows these three as plain Markdown. Formulas and text diagrams show as written. While you write, a table turns back into text when the cursor is in it, or when you click it. Click a link to open it: a web address in the browser, a linked note, task, or project in Buddy. Other attachments, such as PDF files, are listed under the note and open in OpenTodo.

While writing, the bar above the text holds as many choices as fit, with the others under **More**, and the **/** menu offers them all: lists, a check list, headings, a table, a quote, a callout, a code block, a divider, a link, bold, italic, strikethrough, highlight, code, a footnote, today's date, and a drawing. Type **/** at the start of a line or after a space and keep typing to narrow the menu. **⌘ B**, **⌘ I**, and **⌘ K** (**Ctrl** on Windows and Linux) make bold, italic, and a link.

Above the list, **New note** opens a blank note with the cursor in its title; **Enter** creates it and moves to the text. The filter beside the button shows the notes of one project or label. A title is changed by writing in it, and under it you choose the project and add or remove labels; OpenTodo does not move a note between projects shared differently. The **⋯** menu under the title holds **Turn into task**, which makes a task with the note's title, text, project, and labels and moves the note to the Trash (attachments stay with the note), and **Delete**, which asks and then moves it there; **Undo** takes either back. **Settings → Notes open in** chooses Edit, Split, Preview, or the one you used last.

Type **[[** in a note to link a task, another note, or a project, and keep typing to narrow the list, which groups them. The link is written as the web app writes it, and clicking it in Preview opens what it names. A task's screen lists the **Linked notes** that point to it.

While writing, the small button beside a link to a note switches between **link** and **card**. A card shows the start of that note under the line, with **Show all** for the rest. It is written as `![title](?note=…)`, which the web app shows as an ordinary link.

### Drawings

**New drawing** opens [Excalidraw](https://excalidraw.com) inside Buddy. **Save to note** attaches the drawing as an `.excalidraw.png` picture and puts it at the end of the text, so the web app shows it too. Choose it under **Attachments**, or click it in Preview, to draw on it again: Buddy attaches the new version, puts it where the old one was, and only then removes the old one (which needs you to be its author, or an owner or admin of the project). A drawing is stored only when you save, needs attachments turned on at your server, and can be up to 10 MB. Excalidraw loads when first used and fetches nothing from other sites; the Chinese and Japanese handwriting font is not included, and Mermaid import is not available.

Drop files from your desktop on an open note to attach them (up to 25 MB each; your server may set a lower limit). They appear under **Attachments** and open in OpenTodo. On the task screen, dropping files attaches them to the task. Each file has a **×**: Buddy asks "Remove from OpenTodo?" and, on **Remove**, deletes the file from the note. OpenTodo cannot take that back, and text in the note that mentions the file stays.

<img src="images/drawing.png" alt="The drawing editor opened from a note" width="860">

The calendar on the right marks the days that have a daily note: choose one to read it, or press **t** for today's. For a day without one, **Write it in OpenTodo** opens that day's page, because Buddy cannot create a daily note yet. Press **c** to hide or show the calendar.

Under it, the week of the chosen day lists its tasks and events: check a task off, open it, add one for that day through Quick Add, or go to that **Day** or **Week** in the calendar. It is not shown in a workspace with the calendar turned off.

<img src="images/notes.png" alt="The Notes screen with a list of notes and one open to read" width="860">

A note has a **History** at the bottom, closed until you open it. It reads from OpenTodo only then and lists who changed the note and when, as a task's history does. Only that the text changed is shown, not the text.

## Notifications

The **bell** at the foot of the sidebar shows how many notifications you have not read. Open it to see what OpenTodo told you: a task assigned to you, or a mention in a comment, with the project or the start of the comment. Click one to open its task and mark it read. An invitation to a project is listed but answered in OpenTodo. Buddy reads the list when the Planner opens, when you open the bell, and when you come back to the window after a minute; it keeps nothing.

## Projects and labels

The sidebar lists your projects, as a tree, and your labels, in the order OpenTodo keeps them. Open one to work on its open tasks with the same keys as the other lists: a project by section, with its sub-projects linked above and deferred and Someday tasks under **Later**; a label by project. `q` starts a task already filed there.

<img src="images/project.png" alt="A project opened from the sidebar, its tasks grouped by section" width="860">

To keep a project or a label at the top of the sidebar, open it and press `f`, or choose the star beside its name; the same again removes it. These **Favourites** belong to Buddy on this computer: they are not the favourites of the OpenTodo web app, and neither changes the other.

| Key | Does |
| --- | --- |
| `g` `/` | Find a project or a label |
| `g` **⇧ P** | Find a project |
| `g` `l` | Find a label |
| `←` `→` | Fold or unfold the sub-projects of the focused project |
| `[` | Hide or show the sidebar, outside the calendar |
| `e` | Edit the open project or label |
| `i` | See the activity of the open project |
| **⇧ S** | Add a section to the open project |

Numbers show on a project while you point at it, on a folded one, which counts its sub-projects, and on the open label. Projects count open tasks that are not deferred or in Someday. What is folded or hidden is remembered on this computer. Reordering and deleting them stays in OpenTodo, as do saved views.

### Move between sections

In a project, or in an Inbox with sections, press **⇧ M** on a task and choose a section with the arrows and **Enter**, or drag the task by its title onto a section; **No section** takes it out. **⌘ Z** moves it back. Dropping on a section changes only its section; to change where the task sits, see below.

### Reorder tasks

In the Inbox, a project, and a label, put a task where you want it. Drag it by its title and drop it above or below another task of the same group; a line shows where it will land. Or select it and press **Alt ↑** or **Alt ↓** (**Option** on a Mac) to move it one place, and add **Shift** to send it to the top or bottom of its group. **⌘ Z** puts it back.

A task with subtasks moves together with them, and a subtask is ordered among the subtasks of its parent. Only the task's position is written, the way OpenTodo's own app writes it, so the order you make here is the order the web shows in the same project.

Anytime keeps a fixed order, as in OpenTodo. A label is a special case: OpenTodo's web keeps a separate order for each label, which its API does not offer, so moving a task on a label also moves it in its project.

#### Sections and labels

A section moves like a task. Point at its heading and drag the grip at the left, or focus the grip with the keyboard and press **Alt ↑** or **Alt ↓** (with **Shift**, to the top or bottom); a line shows where it lands. In the sidebar, drag a label above or below another, or focus it and use the same keys. **⌘ Z** puts it back. Only the item's position is written, the way OpenTodo's app writes it, so the order is the one the web shows. Projects keep their order from OpenTodo: its API does not offer a way to move them.

#### Today and Upcoming

These two lists start ordered by date and priority, as the button at the top right says (**By date**). Press it to switch to **Manual order**, the order OpenTodo shares between Today and Upcoming, then drag or use **Alt ↑ / ↓** as above. Today moves within its own group, and Upcoming within its day; Earlier and Done today keep their order. Your choice is remembered on this computer. If you try to move a task while the list is ordered by date, Buddy switches to Manual order and asks you to move it again, because only then do the positions match what you see.

### Trash

**Trash** (**g x**) lists the tasks and notes you deleted, newest first. **Restore** (or **r**) puts one back where it was. **Delete…** (or **Delete**) removes it for good after a question, and **Empty the Trash** removes everything after a question. Deleting for good cannot be undone, and OpenTodo also empties the Trash by itself after a while (30 days unless the server is set otherwise). Buddy reads the Trash only while the page is open, shows the 200 most recent items, and keeps nothing. Deleted projects are not listed here: restore them in OpenTodo.

### Create and change

The **+** beside **Projects** or **Labels** creates one, with a name and a colour. On an open project or label, `e` or the pencil renames it or changes its colour; a project can also be archived there, together with its sub-projects, and is brought back in OpenTodo. In a project, **Add section** (or **⇧ S**) adds a section and **Rename** on its heading renames it.

Sub-projects and Inbox sections are made in OpenTodo. With a shared project, OpenTodo lets only its owner or an admin change or archive it, and says so if you cannot. A new project always goes to your default workspace.

### Activity of a project

The clock beside a project's title, or `i`, opens what people did in the project: its tasks, their comments, and the project itself, newest first, such as *Amy completed “Send the final file”* with the time and the changes. It is read from OpenTodo only when you open it, shows the latest 50, and says when older ones are in OpenTodo. In a project you share, it is how you see what your teammates did.

## Calendar

<img src="images/week.png" alt="The Week calendar with timed tasks, an all-day lane, events of other calendars, and coming dates of repeating tasks" width="860">

**Week** (`g w`), **Day** (`g d`), [**Month**](#month) (`g m`), [**Quarter**](#quarter) (`g q`), and the [**Plan**](#plan) (`g ⇧C`) show your tasks by their do date. A task with a time is a block as long as its estimate, or 30 minutes with a dashed edge without one; a task with only a date waits in the **Any time** lane. Completed tasks are struck through. Weeks start on Monday unless you choose Sunday, and on a narrow screen **Calendar** opens on the day.

The arrows or `j` and `k` choose a task or event, `[` and `]` go back and forward, `t` returns to today, and `q` opens Quick Add with the selected day already on the line. Day and week headers show planned estimates against the length of your day; **Settings** sets that length and whether a week starts on Monday or Sunday.

<img src="images/day.png" alt="Moving a task in the Day calendar, with a preview of its new time" width="860">

### Choosing and moving a task

Choosing and moving are two steps, so you can look around the calendar without changing anything.

| Keys | What happens |
| --- | --- |
| **← →** | Choose the nearest day that has something, at about the same time |
| **↑ ↓**, `j` `k` | Choose the next or previous item; in Month and Plan, **↑ ↓** go a week |
| `p` | Pick up the chosen task |
| **← → ↑ ↓**, once picked up | Move it a day left or right, or a quarter of an hour up or down (a week in Month and Plan) |
| **Enter** | Save the move. On a task that is not picked up, open it |
| **Esc** | Put the task down where it was. Nothing is written |
| **⌘ Z** | Undo a saved move |

`u` removes the time and keeps the date, and `s` opens the date picker.

**⇧ ↑** and **⇧ ↓** make a task shorter or longer by a quarter of an hour, which changes its estimate. It is previewed and saved like a move.

### Agenda

`g` **⇧ A**, or `>ga` in Quick Add, lists the coming seven days. Each day shows all-day events, tasks over several days, and deadlines first, then everything with a time, then tasks at any time, with the planned time and meetings beside its name. A red line marks now; what is under way is highlighted and what has ended is dimmed. Select with `j` `k` or the arrows, open with Enter, complete with `c`, change the date with `s`, and add on that day with `q`; `[` `]` page by week and `t` returns to today. Tasks are moved in Day or Week.

<img src="images/agenda.png" alt="The Agenda, a week listed day by day" width="860">

At the foot of the sidebar, **Now** names what is under way today, or **Next** what comes after; choose it to open the Agenda.

### Month

<img src="images/month.png" alt="The Month calendar with three items in each day and planned time against the length of a day" width="860">

The month is shown in whole weeks. A day lists its all-day events, then what has a time, then the other tasks, and folds the rest into **+N more**, which opens the day. From today on, a day shows the planned estimates against the length of your day: red when the tasks pass it, amber when only the meetings do.

The arrows choose a task; once you pick it up with `p`, they move it a day left or right, or a week up or down, keeping its time, and **Enter** saves. `[` and `]` change the month. Lengths are changed in Day or Week.

### Quarter

<img src="images/quarter.png" alt="The Quarter with three months side by side, bars for each day, rings for events, and dots on full days" width="860">

The three months of the calendar quarter, to be read rather than changed. A day draws up to three bars, solid for a task and dashed for a coming repeating date, then **+N**. A ring marks a day with events; from today on, a red dot marks a day whose tasks pass the length of your day, and an amber one a day that only the meetings tip over.

The arrows choose a day or a week, **Page Up** and **Page Down** a month, **Home** and **End** the ends of the month, `[` and `]` a quarter. The line under the title describes the chosen day. **Enter**, or a click, opens it in Day; a month's name opens it in Month. `q` adds a task on the chosen day.

### Plan

<img src="images/plan.png" alt="The Plan with the next fourteen days, each with a bar of planned time against the length of a day" width="860">

The Plan shows the coming days from today: 14, or 3, 7, or 21 chosen in the view menu. Each day has a bar of planned time against the length of your day, solid for tasks, hatched for meetings, and light for repeating dates. Here the total counts all three, and turns red when it passes the day. Moving works as in Month, and `[` and `]` turn the page.

<img src="images/inboxplan.png" alt="Planning from the Inbox: the waiting tasks beside the days, with a preview on the chosen day" width="860">

`l` puts the Inbox tasks that have no do date beside the days. **↑ ↓** pick a task, **← →** pick a day from today on, and **Enter** gives the task that date; the next one is then selected. **⌘ Z** takes the date away again. **Esc** closes the list. While it is open, eight days are shown at a time.

### Tasks over several days

A task that [spans days](https://open-todo.app/docs/tasks-that-span-days/) in OpenTodo, from its start date to its do date, is drawn on each of them: as a bar above **Any time** in Week and across the weeks in Month, and as an item marked **Day 2 of 3** in Day and Plan. It never takes a block of the grid; a time of day shows on its last day as **until 17:00**. Its estimate counts on the last day only.

| Key | Action |
| --- | --- |
| `p`, then **← →** (and **↑ ↓** in Month and Plan) | Move all its days, by a day or a week |
| **⇧ ← →** | Move the last day |
| **⌥ ⇧ ← →** (**Alt ⇧ ← →** on Windows and Linux) | Move the first day |

**Enter** saves and **⌘ Z** puts the days back. To make a task of one day span days, drag its right end with [the mouse](#moving-with-the-mouse); there is no key for that. The coming dates of a repeating task of this kind show on one day each.

### Deadlines

An open task's [deadline](https://open-todo.app/docs/deadlines-and-start-dates/) is marked with an amber diamond on its day: above **Any time** in Day and Week, at the end of the day in Month, and in the day's column in Plan. When the task is planned for that same day, the diamond sits on the task. With a mark selected, **Enter** opens the task and `d` changes the deadline. Marks cannot be moved and do not count as planned time.

### Overlapping blocks

In Week, a block that overlaps another is drawn inset over it. The selected block comes to the front. Day shows them side by side.

### What the calendar shows

The **⋯** button (`v`) holds choices of this computer: whether completed tasks, coming repeating dates, and deadlines are shown, whether tasks are coloured by project, by their first label, or by priority, how many days the Plan has, and which other calendars appear. Planned time counts what is shown.

### Other calendars

When your server offers [calendar feeds](https://open-todo.app/docs/other-calendars/) or calendar sync, their events appear beside your tasks, read-only. **Enter** shows when and where. `a` opens the view menu at the calendars, to hide them on this computer; hiding one in the OpenTodo web app does not hide it here.

### Repeating tasks

The coming dates of a repeating task are drawn with a dashed edge, as the server computes them, from today on. With one selected:

| Key | Action, for that date only |
| --- | --- |
| `c` | Complete it |
| **⇧ K** | Skip it |
| `p`, arrows, then **Enter** | Move it |

**⌘ Z** opens a completed or skipped date again, or moves a moved one back. The date then stays as an item of its own on that day, no longer dashed.

The block on the series' own date can be completed (`c`), skipped (**⇧ K**), and made shorter or longer; the length applies to the series. Completing or skipping it moves the series on, which cannot be undone here. Moving it, and changing the rule, stay in OpenTodo. A server without this list, or more than 40 repeating tasks in a range, leaves some out, and the calendar says so.

### Moving with the mouse

Everything the arrows do, the mouse does too, and the same rules and the same **⌘ Z** apply. A drop saves at once; **Esc** during a drag cancels it.

| Drag | To |
| --- | --- |
| A block in Day or Week | Another time or day, in steps of 15 minutes, or into **Any time** |
| The bottom edge of a block | Make it shorter or longer, in steps of 15 minutes |
| A task in Month or Plan | Another day; it keeps its time |
| A bar, a task over several days | Another place: all its days move by the same number of days, in Month, Plan, and Week |
| An Inbox task, from the list beside the calendar | A day in Plan, or a day or an hour in Day and Week |

In Day and Week, `l` shows the Inbox beside the calendar to drag from; in Plan the list opens with `l` as before. In Month, Plan, and Week, drag an end of a task over several days to change its first or last day, or the right end of a task of one day to make it span days. That gives the task a start date, so OpenTodo also defers it until that day; **⌘ Z** takes it back. A task of one day that already has a start date cannot be stretched this way: change it in OpenTodo. The original stays dimmed while a copy shows where the task would land. Events of other calendars, deadlines, completed tasks, and the series' own date cannot be dragged, and the calendar says why. Resizing from the top edge is not in Buddy yet.

Filters stay in OpenTodo.

## Work on a task from the list

<img src="images/planner.gif" alt="Completing a task and switching views from the keyboard" width="860">

Move with `j` and `k`, then press a [key](keyboard.md#tasks-in-a-list): `c` completes, `1`–`4` set the priority, `s` schedules, `m` moves to a project. **⌘ Z** undoes a completion.

<img src="images/edit.gif" alt="Changing priority, project, and date" width="860">

When a picker is open, just type to filter it. The date picker also accepts written dates such as `next monday`.

## The task screen

Press **Enter** on a task.

<img src="images/task.png" alt="A task with its description and properties" width="860">

You can change the title, description, do date and time, priority, labels, project, deadline, start date, how the task repeats, and who it is assigned to; add files and links; start or stop its timer; and complete or reopen it. **⌘ O** opens it in OpenTodo.

**Repeat** (`r`) offers common choices, or you can write your own words. OpenTodo reads them and writes its own rule, which Buddy then shows; if it does not recognise the words, nothing changes. **Stop repeating** ends it.


### Start date and days

**⇧ S**, or **+ Add → Start date**, sets the day a task becomes relevant: until then OpenTodo keeps it out of Today, Upcoming, and Anytime, and its project lists it under Later. The start cannot be after the do date. **No start date** clears it. When the task has a do date, **Draw across the days, up to the do date** turns it into a range, shown as a bar in the calendar; with no start before the do date the range begins the day before, and you can pick the first day. **Draw as one day** keeps the start date and goes back to a single day. A repeating task keeps its days in OpenTodo.

### Assign a task

In a shared project, press **⇧ A** on the task screen, or choose **Assignee**, and pick a member of the project; **Nobody** takes the assignment off. A task in your Inbox or in a project you have not shared can only be yours, so the row appears only when there is someone else to choose. OpenTodo tells the person it was given to, and it refuses anyone who is not a member of the project. Buddy lists names only, never email addresses, and a viewer of a project cannot assign.

### Writing a repeat

These are the same words Quick Add understands, as OpenTodo's [Quick Add guide](https://open-todo.app/docs/quick-add/) lists them. They work in ten languages, such as `toda segunda-feira`, and the full rules are in OpenTodo's [recurrence guide](https://open-todo.app/docs/recurrence/).

| Write | It repeats |
| --- | --- |
| `every day`, `daily`, `weekly`, `monthly`, `yearly` | Every day, week, month, or year |
| `every weekday` | Monday to Friday |
| `every Monday` | Every Monday |
| `every mon, wed and fri` | On those days |
| `every 2 weeks on Saturday` | Every second Saturday |
| `every other Friday`, `every other week` | Every second one |
| `every 15th`, `every last day` | On that day of the month |
| `every 2nd Tuesday`, `every last Friday` | On that weekday of the month |
| `every 3 days after completion` | Three days after you complete it, each time |

Add `until 31 Dec` or `for 10 times` at the end to stop the series. A task that has no do date takes the first date the rule gives, or the one you write, as in `every Monday from 16 Nov`. **A task that already has a do date keeps it**; change the dates of a repeating task in OpenTodo or from the calendar.

**⌘ ⌫** (or **Delete** in the footer) moves the task to the OpenTodo Trash, with its subtasks. In a list, select it and press **⌫**. Both offer **Undo** (**⌘ Z**) for a few seconds, which brings the task and its subtasks back. After that, restore it from the Trash in OpenTodo. Quick Add's task screen does not offer this.

### Subtasks

In every list, a task with subtasks shows how many are done, such as `1/3`, next to its title.

Under the properties, **Subtasks** lists the direct subtasks of the task with how many are done, such as **1 of 3**. Click the circle to complete or reopen one, click its title to open it (**Esc** goes back to the task), and type in **Add a subtask** and press **Enter** to add another; the line stays ready for the next. **a** jumps to that line. A subtask is added in the same project as its task.

Completing a task also completes its open subtasks, as OpenTodo does by default (if your OpenTodo account is set to keep open subtasks, Buddy leaves them open too), and the message says how many. **⌘ Z** reopens the task and those subtasks. If you turned off OpenTodo's **Complete subtasks with parent**, Buddy cannot see that setting and still completes them; use **⌘ Z** to put them back.

### Reminders

**Reminders** lists the reminders of the task with when each fires. **Add a reminder** offers *At the due time*, *10 minutes before*, *30 minutes before*, *1 hour before*, and *1 day before* when the task has a date and time; the same kind of choices counted from the deadline when it has one; and **At a chosen time**, which does not depend on the task's date. Click a reminder to change when it fires, or **×** to remove it; **Undo** brings it back for a few seconds. A task has at most ten.

A reminder that follows the date moves with it. If the task has no date, it is listed as **Needs a date**. Reminders for a place are set on your phone and only shown here.

### Comments

**Comments** shows the thread of the task. Write in the box and press **⌘ Enter** (or **Comment**) to add one. **Reply** answers a comment (one level). **Edit** and **Delete** appear on your own comments only. Each comment shows who wrote it by name, taken from the members of the task's project (*A teammate* when that name cannot be found). Under each comment, the reactions people chose show with a count; click one to add or take away yours, or **＋** to pick from the six OpenTodo offers (👍 ❤️ ✅ 👀 🎉 ❓). To name someone, type **@** and the start of their name in a task of a shared project, choose with **↑ ↓** and **Enter** (or **Tab**, or a click), and the name is written as `@Name`. OpenTodo tells that person, and the names in a comment are drawn in colour. Taking a name out of a comment you edit takes the mention away. Personal tasks have nobody to name.

### History

**History**, at the bottom of the task, is closed until you open it, and Buddy reads it from OpenTodo only then. It lists the latest changes newest first: who (*You*, *A teammate*, or *An assistant*), when, and a line for each change, such as `Priority: 4 → 1`. A description shows only that it changed. If the server has older changes, a line says they are in OpenTodo.

**Activity**, just below it, works the same way and adds what people did on the task, comments included, with the name of whoever did it: *Amy commented*, *You edited*. History lists field changes; Activity tells the story.

If a description changed on the server while you were editing, the companion does not overwrite it silently.
