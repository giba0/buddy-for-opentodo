# Changelog

This changelog records user-visible changes. Releases follow [Semantic Versioning](VERSIONING.md).

## [Unreleased]

## [0.10.1] - 2026-12-11

Fixes found after 0.10.0, one of them reported on Reddit.

### Fixed

- **Keyboard in the sidebar**: after you Tab to a button in the Planner's sidebar, the arrow keys move to the previous or next one (and sideways among the icons at the foot), instead of moving the list behind it. **Enter** opens the view and hands the arrows back to the list, and **h** returns to the sidebar on the open view. ([#218](https://github.com/giba0/buddy-for-opentodo/issues/218))
- A stored global shortcut that equals another action's default no longer leaves two actions on one key at startup: the shortcut you stored is kept, and the other action takes a free one, shown in Settings. ([#212](https://github.com/giba0/buddy-for-opentodo/issues/212))
- A task or page asked for from the tray or Settings while the note of the day is open is no longer lost: an empty line gives way to it, and a line with text stays and says to finish or clear it first. ([#213](https://github.com/giba0/buddy-for-opentodo/issues/213))
- An entry of the note of the day keeps its blank lines and indentation. ([#214](https://github.com/giba0/buddy-for-opentodo/issues/214))

## [0.10.0] - 2026-12-11

The task screen becomes a complete place to work: subtasks, comments with mentions, time, reminders, repeating, assignee, and start date are all there, and lists can be put in your own order. Quick Add captures notes as quickly as tasks, with a shortcut for each and one for a note of the day.

### Added

**On the task screen**

- **Subtasks**: see them with their progress, complete, reopen, open, and add one (**a**). Completing a task completes its open subtasks, as OpenTodo does by default, and **Undo** reopens them. ([#73](https://github.com/giba0/buddy-for-opentodo/issues/73))
- **Comments**: read the thread, add a comment, reply, and edit or delete your own. ([#74](https://github.com/giba0/buddy-for-opentodo/issues/74))
- **Mentions** in comments: type **@** and a name to name a member of a shared project, who is told by OpenTodo, and comments show the author's name instead of *A teammate*. ([#106](https://github.com/giba0/buddy-for-opentodo/issues/106))
- **Reactions** on comments: see who reacted with which of the six reactions, and add or take away yours. ([#105](https://github.com/giba0/buddy-for-opentodo/issues/105))
- **Reminders**: see them, add one before the due time or the deadline or at a chosen time, change it, and remove it, with Undo. ([#75](https://github.com/giba0/buddy-for-opentodo/issues/75))
- **Repeat** (`r`): choose how a task repeats, such as every weekday or every 2 weeks, or write it in words. OpenTodo reads the words into its own rule, and **Stop repeating** ends it.
- **Assignee** (**⇧ A**): give a task in a shared project to one of its members, or to nobody. Only names are listed, and the row appears only when there is someone to choose.
- **Start date** (**⇧ S**): choose the day a task becomes relevant, and draw it across the days up to its do date or back to one day.
- **Time spent**: the time entries of a task with their total, and a way to correct their start, end, and note, or delete one, with **Undo**. ([#110](https://github.com/giba0/buddy-for-opentodo/issues/110))
- **History** (who changed what and when) and **Activity** (who did what, comments included) of a task, read from OpenTodo only when you open them. ([#82](https://github.com/giba0/buddy-for-opentodo/issues/82))
- **Delete a task** from the Planner: **⌫** on a list row, or **⌘ ⌫** on the task screen. It goes to the OpenTodo Trash with its subtasks, and **Undo** brings it all back. ([#76](https://github.com/giba0/buddy-for-opentodo/issues/76))

**Your own order**

- Reorder tasks in the Inbox, projects, and labels: drag a task above or below another, or press **Alt ↑ / ↓** (with **Shift** for the top or bottom). A line shows where it lands, subtasks move with their parent, and **Undo** puts it back.
- Reorder **sections** (drag the grip beside a heading) and **labels** (drag in the sidebar), or use **Alt ↑ / ↓** on either, with **Undo**.
- Today and Upcoming can follow OpenTodo's manual order: a button at the top right switches between **By date** and **Manual order**, and tasks then move within their group or day like any other list.

**Around the Planner**

- A **Trash** page (**g x**) lists deleted tasks and notes, restores them, deletes one for good, or empties the Trash, after a question.
- **Notifications**: a bell at the foot of the sidebar with the unread count, and a list of what OpenTodo tells you (assigned to you, mentioned). Click one to open its task and mark it read. ([#129](https://github.com/giba0/buddy-for-opentodo/issues/129))
- **Activity** of a project (the clock beside its title, or `i`): who did what, comments included, newest first.
- **History** of a note, at the bottom of the note, read from OpenTodo only when you open it. ([#107](https://github.com/giba0/buddy-for-opentodo/issues/107))
- **API tokens** in Settings: see what has access to your account and when each token was last used, and revoke the ones you no longer use.
- **Settings** shows whether your OpenTodo server answers, the version it reports, and its response time, with **Check again**. ([#157](https://github.com/giba0/buddy-for-opentodo/issues/157))
- **Sign out** in Settings removes the account and its token from this computer. Connecting another account now also removes the earlier one's token.
- **Settings** has a **Buy me a coffee** button that opens the author's page in your browser.

**Quick Add**

- **Dictate** a task: the microphone button or **⌘⇧D** records a phrase of up to a minute, your OpenTodo server turns it into text, and the line is read as if you had typed it.
- **`>a`** adds a line at the end of a note, or of a task's note, without opening it or replacing anything.
- Quick Add's task search can move the task you opened to the Trash, with **Undo**, as the Planner does.
- **A shortcut of its own for notes.** A second global shortcut (Settings, **New note shortcut**; **⌘ ⌥ Space** by default) opens Quick Add straight on a new note: the first line is the title, **Shift Enter** writes the body, and files pasted or dropped are attached. The task shortcut is unchanged.
- **A note for the day.** A fourth global shortcut (Settings, **Daily note shortcut**; **⌘ ⌥ J** by default) opens one line with today's note below it. **Enter** adds the line, with its time, to a note named "Daily · date", creating it on the first entry, and the note below shows everything added so far, so the end of the day is one note to read. `>d` does the same from Quick Add, and a task you were typing becomes the entry. It is an ordinary note in OpenTodo. The separate-note shortcut stays for one note per idea. Paste, drop, or **Attach** files on an entry: they are sent when you press **Enter**, pictures show in the note, other files are attached to it and named in the entry, and the note's files are listed as chips under the text, each with a × that removes it after a confirmation. The files of a note in the Planner have the same ×.
- **Task or note, one key away.** **⌘ ⌥ X** turns the task you are typing into a note, and the note back into a task, keeping the title and the text, so a wrong guess costs nothing. An empty note left open gives way to the task bar the next time you open Quick Add.

**Notes**

- A note can be created, renamed, given a project and labels, and moved to the Trash (with Undo) on the Notes page, and the list filtered by project or label.
- **⌘ K** in the Planner searches tasks, note titles and text, projects, and labels in one place.
- **[[** in a note links tasks, notes, and projects, and a task lists the notes that link to it. A linked note can be shown as a card inside another note.
- A note can be turned into a task, with Undo, and **Settings** chooses how notes open.
- A formatting bar and a **/** menu in notes, and **⌘ B**, **⌘ I**, and **⌘ K** for bold, italic, and links.
- Files dropped on an open note are attached to it, as they already could be on a task and in Quick Add. Each file listed under a note has a **×** that removes it from OpenTodo after you confirm; OpenTodo cannot take that back, and text that mentions the file stays.
- **Notes with the keyboard**: **j** and **k** (or the arrows) move along the list, **Enter** writes in the open note with the cursor after the last line, **Esc** returns to the list, and a footer lists the keys, as the calendar's does.
- A **What's new** tour with a short clip for each highlight of this release.

### Changed

- The user guide is now part of the website, with a menu, an "on this page" list, and previous/next links, instead of a list of files on GitHub.
- Lists show how many of a task's subtasks are done (for example `1/3`) next to its title.
- In the calendar, the arrows now only **choose** a task or event, as they do in a list; **p** picks the selected task up, and then they move it. **Enter** saves, **Esc** puts it down, and **Enter** on a task that is not picked up opens it. **Shift** and **Alt** with an arrow still change the days of a task that spans several.
- The Planner's sidebar follows the web's order: Inbox, Today, Upcoming, Calendar, Anytime, then Habits, Notes, and Trash.

### Fixed

- Completing a task leaves its open subtasks alone when your OpenTodo account is set to keep them, as the web does.
- Tables are drawn while you edit a note, not only in Preview, with the formatting and links of their cells.
- A note is no longer reported as changed elsewhere when only its version changed and its text did not.

### Known limits

- Projects cannot be reordered yet: OpenTodo does not document a position for them. A request is open with the OpenTodo maintainer.
- Deleted projects, sections, and labels are not listed in the Trash, because OpenTodo does not offer a way to list them.
- Linux packages have not been runtime-validated.

## [0.9.0] - 2026-12-08

Notes come to Buddy, and the Planner can have a window of its own.

### Added

- A **Notes** screen (**g e**) that lists your notes, with their pictures and links, and a calendar of daily notes with the week's tasks and events.
- Notes can be edited, with **Edit**, **Split**, and **Preview** views. A note changed elsewhere is never overwritten.
- Drawings with Excalidraw: create one in a note, saved as an attached picture, and edit it again.
- Tables, `==highlight==`, footnotes, and callouts are drawn in notes and task descriptions, and attached pictures are shown in a task's description.
- The Planner can open as an ordinary window that you can minimise, maximise, and leave open (**Settings → Open the Planner as**). It remembers its size and place, and opens when Buddy starts or is opened again.
- A **What's new** screen after an update, with a short clip for each highlight.
- **Report a problem** and **Suggest a feature** in Settings and the tray menu, opening GitHub with the version and system filled in.

### Fixed

- On Windows and Linux, opening Buddy while it is running no longer starts a second copy.
- The lists in Settings can be chosen from when the floating window is over a full-screen app.

### Known limits

- Linux packages have not been runtime-validated.
- A daily note can be opened and edited but not created in Buddy: an empty day opens OpenTodo.
- End-to-end encrypted accounts are not supported.

## [0.8.0] - 2026-12-07

The first version without the `-alpha` suffix. Buddy is still before 1.0.

### Added

- A **Habits** screen (**g h**): today's progress, checking in, logging another amount, and correcting the last 14 days.
- Connect over plain HTTP to a server on your own network (`localhost`, a private address, or a `.local` name), after a warning, as the OpenTodo Android app does. Public addresses still need HTTPS. ([#43](https://github.com/giba0/buddy-for-opentodo/issues/43))
- Move a task between the sections of a project or of the Inbox: **⇧ M**, or drag it by its title; **⌘ Z** moves it back. Empty Inbox sections are now listed.
- Create projects and labels, rename them and change their colour, archive a project, and add or rename sections, from the Planner. Deleting and reordering stay in OpenTodo.
- **Favourites** in the Planner's sidebar: open a project or a label and press `f`, or choose the star beside its name. They are kept on this computer and are separate from the favourites of the OpenTodo web app.

### Known limits

- The new features were tried on macOS. They have not been tried on Windows or Linux.
- The in-app update has not yet been tried on a real installation: updating from `0.7.0-alpha.1` to this version is its first use. If it fails, use the download page.
- Habits: up to 40 are listed; clearing a day does not bring back a repeating date that moved on; the screen is not offered under All workspaces.
- There is no sign out yet. To remove the token, delete the credential store entries named in the installation guide, and revoke it in OpenTodo.

## [0.7.0-alpha.1] - 2026-12-07

### Added

- **Install and restart** in Settings updates Buddy in place: it downloads the new version, checks its signature, installs it, and restarts. Nothing is installed until you press it, and turning off version checks turns it off too. Available on macOS, Windows, and the Linux AppImage; other installs keep the download page. The signature is the project's own update key, not an Apple or Microsoft signature, so macOS and Windows still treat the app as unsigned. The first version with this button has to be installed by hand.
- In Month, Plan, and Week, drag either end of a task over several days to change its first or last day. Drag the right end of a task of one day to make it span days; OpenTodo then also defers it until the first day. A task that already has a start date keeps it. **⌘ Z** takes the change back.
- The Planner's Inbox is grouped by your Inbox sections (OpenTodo 1.17), with tasks outside any section first. Create and manage sections in OpenTodo.
- A new version is now marked where you look: a small **Update** mark in the tray panel's footer and a dot on the tray icon, besides the entry in the tray menu. Both go away when the check is turned off.

### Changed

- The Planner, the tray, and Quick Add load with fewer and faster requests: project and label names are kept in memory for up to five minutes, the connection to your server stays open longer, and the calendar asks for the dates of eight repeating tasks at a time. A project renamed elsewhere can take those minutes to show; **Refresh** reads it at once.
- The tray panel is wider (420 instead of 376 points), so that a 12-hour time such as "Updated 7:14 PM" no longer wraps.

### Fixed

- A repeating task you left open reminds you again on its later days, as OpenTodo 1.17 does. A habit you graduated shows no reminder.
- Completing a habit that counts an amount, such as 8 glasses a day, adds its step to today, as OpenTodo does, instead of finishing the whole day. This applies to the Planner, the calendar, the task screen, the tray panel, and **Done** on a reminder.

### Known limits

- The in-app update has not been tried on a real installation: that needs the version after this one. If it fails, use the download page. After an update the system may warn again, and macOS may ask for your Keychain password.
- Dragging has not been tested on Windows and Linux.
- The faster loading has not been measured.
- A habit check-in has no Undo in Buddy.
- Inbox sections and repeating reminders need OpenTodo 1.17 or newer.

## [0.6.0-alpha.1] - 2026-12-06

### Added

- Drag and drop on the calendar. Drag an Inbox task onto the Plan, or onto a day or an hour in Day and Week, where `l` shows the Inbox beside the calendar. Drag a block in Day or Week to another time or day, or into Any time, in steps of 15 minutes, and its bottom edge to change its length. In Month and Plan, drag a task to another day; it keeps its time. Drag a task that spans days and all its days move together, in Month, Plan, and Week. A drop saves at once and **⌘ Z** takes it back; **Esc** cancels a drag. Events of other calendars, deadlines, completed tasks, and a series' own date cannot be dragged. Dragging the ends of a bar and resizing from a block's top edge are not in yet.
- A dark appearance that follows the system's light or dark setting.
- `BUDDY_TIMING=1`, set when you start Buddy, prints how long each request to your server takes. It prints no task text, query, or token.
- A guide section on moving with the mouse, the appearance and clock, the default reminder, and a slow Planner, with pictures of the dark appearance.

### Changed

- Times of day follow the time format chosen in OpenTodo (12-hour or 24-hour), read from your server now and then with the tray's update, not for each time shown. With a server that does not send it yet, or before it is read, they follow the system's clock instead of always showing 24-hour times.
- Quick Add gives a task with a date the default reminder set in OpenTodo's settings, as the OpenTodo apps do, unless the line already sets a relative reminder.
- Times of day are drawn faster, and the account's time format is read from the server at most once every 15 minutes.
- Buddy keeps its connection to your server open and asks for compressed answers, so the Planner and the calendar load faster, most of all on a server that is far from you. Coming back to the window within a minute of the last read no longer reads everything again; the Refresh button does.

### Known limits

- Drag and drop has been tested on macOS only. Please report what you find on Windows and Linux.
- The dark appearance has been tested on macOS and Windows.
- The time format needs a server that sends it, which released OpenTodo servers do not yet. Until then Buddy follows the system's clock, so a computer set to a 12-hour clock now shows 12-hour times.

## [0.5.0-alpha.1] - 2026-12-06

### Added

- Workspaces (`g ⇧W`, `>gh`): with two or more, a switcher at the top of the sidebar, All workspaces for Today, Upcoming, and the calendar, and every list narrowed to the chosen one.
- Anytime (`g n`, `>gn`): open tasks with no date, by project, long projects shortened until asked for.
- An Agenda in the calendar (`g ⇧A`, `>ga`): the coming week as a list, with a line at the present time. The foot of the sidebar names what is under way today or what comes next.
- Projects and labels in the Planner's sidebar, with counts and folding, found with `g /`, `g ⇧P`, or `g l`. Open one to work on its tasks, a project by section and a label by project; `q` adds a task there. `[` hides the sidebar.
- A calendar in the Planner, by day and by week: tasks by their do date and time, read-only events of your other calendars, and the coming dates of repeating tasks. Select, open, complete, and add tasks from the keyboard; move a task with the arrows and save with Enter, with Undo. Open it with `g d`, `g w`, `>gd`, or `>gw`.
- In the calendar, change a task's length with Shift and the up or down arrow, and complete, skip, or move one date of a repeating task, with Undo where the server allows it.
- Settings for the first day of the week and the length of a day, against which planned time is shown.
- A read-only Quarter (`g q`, `>gq`): the three months side by side, with bars for each day, rings for events, a mark on days over their length, and the keyboard to choose and open a day.
- A Plan of the coming 3, 7, 14, or 21 days (`g ⇧C`, `>gc`) with planned time against the length of a day, and planning of Inbox tasks onto those days from the keyboard (`l`), with Undo.
- Tasks over several days on the calendar, from their start date to their do date: bars in Week and Month and a place such as "Day 2 of 3" in Day and Plan. Arrows move all the days; with Shift, the last day; with Shift and Alt (Option), the first.
- Deadlines on the calendar, marked with a diamond on their day; `d` changes the selected one. In Week, overlapping blocks are stacked so their titles stay readable.
- A Month calendar (`g m`, `>gm`), and a view menu (`v`) to hide completed tasks or repeating dates, colour tasks by project, label, or priority, and choose calendars.

### Changed

- **Open OpenTodo** and task links open in the web app installed for your server, when there is one: a Safari web app on macOS, or a Microsoft Edge app on Windows. Otherwise the default browser is used, as before. Settings has a choice to always use the browser. On Windows, an app that is already open gets a second window.
- Windows has been tested by the project owner.

## [0.4.1-alpha.1] - 2026-12-05

### Added

- A notice when a newer Buddy release exists, in the Planner, Settings, and the tray menu. Buddy asks GitHub once a day, sends nothing about you or your tasks, and the check can be turned off. It does not download or install anything.
- A project website published with GitHub Pages.

### Changed

- On Windows and Linux, the floating window, tray panel, and reminder card have a defined edge instead of a shadow.

### Fixed

- On Windows, requests after connecting failed with "builder error": the saved token is now read the way it was stored. A saved account starts working without reconnecting.
- On Windows, an outline and shadow no longer surround the unused area of the floating window.
- The date picker's text field no longer takes the large Quick Add input style, and the picker has clearer spacing and buttons.
- The AppImage file name in the installation guide.

## [0.4.0-alpha.1] - 2026-12-05

The companion is now Buddy for OpenTodo.

### Upgrade notes

- Buddy is installed as a new application with a new identifier, `io.github.giba0.buddy`. Uninstall OpenTodo Desktop, install Buddy, connect your server again, and set your shortcuts and preferences. Nothing is lost on the server.
- Windows and Linux have not been runtime-validated by the project owner. Please report what you find.

### Changed

- New name, **Buddy for OpenTodo**, with its own application icon and menu bar icon. The executable, package, and repository are `buddy-for-opentodo`.

### Added

- The MIT license for the project's own code and documentation. The icons stay under AGPL-3.0.
- A user guide with screenshots and short recordings, a rewritten README, security, support, and conduct documents, and issue and pull request templates.

### Removed

- The archived OpenTodo v1.13.3 source, the unused synchronization and storage crates, and the third-party notices file. The earlier source remains in the `v0.1.0-alpha.9` tag.
- The installers of earlier previews were withdrawn from the releases page. Their tags remain.

## [0.3.0-alpha.1] - 2026-12-04

The companion grows from Quick Add into a keyboard-first desk beside OpenTodo.

### Upgrade notes

- Install over `0.2.0-alpha.1`; the saved account and settings are kept. Settings and account setup are now pages of the floating window instead of separate windows.
- Windows and Linux have not been runtime-validated by the project owner. Please report what you find, with the operating system, desktop environment, and X11 or Wayland.

### Added

- Keyboard-first use with the keys of the OpenTodo web app: `g` then `t`, `u`, `i`, or `s` to go to a view; `j` and `k`, `c`, `1`–`4`, `s`, `d`, `⇧L`, `m`, `y`, `F2`, and `q` on tasks; `?` lists them. Pickers filter as you type and accept written dates, `>gt`, `>gu`, `>gi`, and `>gs` go to a view from Quick Add, and ⌘K or Ctrl+K finds a task. Escape first leaves a text field. In the Planner, `g` keys replace `1`–`3` for the views.
- Account setup and settings moved into the floating window, which grows out of the Quick Add bar and can be dragged. Escape returns from the Planner to the bar.
- A Planner with Today, Upcoming, and Inbox: complete, reschedule, time, and open tasks, or move overdue ones to today. Open it from the tray or with `>p`.
- A reminder card for time reminders that come due while the companion runs, with Done, Start timer, snooze, and Dismiss. It can be turned off in Settings.
- Quick Add commands, opened by typing `>`.
- Task search with `>f`, which fetches tasks on demand, ignores accents, and shows the chosen task inside Quick Add, where its title, description, date, priority, labels, project, and deadline can be changed, files and links added, and the task completed, reopened, or opened in the browser. Completed tasks are hidden unless enabled in Settings.
- A task panel under the tray icon with overdue and today's tasks: complete or time a task with one click, open it in Quick Add, and undo a completion. The update interval is chosen in Settings.
- `>t` starts a timer on a matching task or on a newly added one, search results start it with ⌘T or Ctrl+T, `>s` stops the running timer, and Quick Add shows it while the line is empty.
- A timer that can be started and stopped from the panel or the task screen, shown beside the tray icon while it runs (in the tooltip on Windows).
- A Markdown description for tasks, opened with Shift+Enter.
- Toolbar buttons for date, priority, project, and labels that write the matching Quick Add words.
- Task and note attachments: paste, drop, or choose files; pictures appear inside the note editor.
- A pin that keeps Quick Add open while you use other windows. On macOS and Windows it also stays open while a file is being dragged towards it.
- Note capture with `>n`: a one-line title, an optional Markdown editor with live preview opened with `Shift+Enter`, and projects and labels chosen from suggestions. An unsaved note stays while the companion is running.

### Changed

- Show Quick Add previews shortly after typing pauses instead of at most once every 1.05 seconds, while staying under the server's parse rate limit.
- Redesign Quick Add with tighter spacing, vector icons, and the OpenTodo web default accent and detail colors.
- Show only the platform's own modifier key in the Quick Add shortcut hint and remove the parser note from the footer.

### Fixed

- Keep recognized details on screen while Quick Add waits for a new preview instead of blinking on every keystroke.
- Stop the Quick Add footer corners from protruding past the rounded window edge.
- Show project colors as clean dots in the suggestion list.

## [0.2.0-alpha.1] - 2026-12-04

This is the first preview of the native OpenTodo companion architecture. The previous alpha.9 full-client application remains a separate release and its unsynchronized WebView data is not imported.

### Added

- Native floating Quick Add with a configurable global shortcut and system tray entry.
- Server-backed project and label suggestions, OpenTodo's official Quick Add parser, and task creation through the OpenTodo REST API.
- Operating-system credential storage for the API token and default-browser links to the full OpenTodo workspace and created tasks.
- macOS Apple silicon and Intel, Windows x64, and Linux x64 package builds.

### Changed

- The OpenTodo PWA is the full task workspace. This companion does not bundle or load the OpenTodo web frontend and does not keep a local task database or offline capture queue.
- The archived v1.13.3 frontend remains in the repository with its AGPL-3.0-only notices but is not part of this application's build or release packages.

### Fixed

- Keep Quick Add visually stable while the server parses or creates a task, without an intermediate loading panel or spinner.
- Preserve Quick Add keyboard focus through task submission so Escape can close the capture window after the form clears.

### Upgrade notes

- The companion does not import unsynchronized tasks or browser storage from alpha.9. Confirm earlier changes have reached the OpenTodo server before replacing or removing the old build.
- The companion requires a full-access API token and an internet connection to preview and create tasks. End-to-end encrypted accounts, offline capture, and native reminder delivery are not supported.

### Validation status

- The owner confirmed the macOS Quick Add interaction. Windows and Linux packages are provided for community testing and have not been runtime-validated by the project owner.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned. The project-wide license for original desktop-shell code has not yet been selected.

## [0.1.0-alpha.9] - 2026-12-03

This preview bundles OpenTodo's web client at v1.13.3 and connects it to the configured OpenTodo server through a local Rust proxy. It also contains desktop-specific changes to support native capture and notifications.

### Added

- Bundle the pinned OpenTodo frontend source and build it with the desktop application.
- Use a server-specific loopback origin for the bundled interface and proxy its API and health requests to the configured HTTPS server.
- Open OpenTodo's native Quick Add composer in a dedicated floating capture window, preserving its natural-language parsing and local-first task creation.
- Forward due reminders through the native notification bridge before rendering the OpenTodo web reminder card.
- Include macOS Apple silicon and Intel, Windows x64, and Linux x64 package builds in the release workflow.

### Fixed

- Configure macOS Quick Add panel operations on the AppKit main thread to avoid the startup crash.
- Serve precompressed frontend assets with the correct response headers.
- Keep the native reminder card suppressed only when the operating system accepts the native notification request; retain the OpenTodo card if native dispatch fails.
- Avoid sending a second browser notification when the native desktop bridge is available.

### Upgrade notes

- This build uses a different, server-specific WebView origin from earlier desktop previews. Users may need to sign in again.
- Unsynchronized local changes from earlier builds are not migrated automatically. Keep the previous application data intact until the server has received all pending changes.

### Validation status

- macOS is the primary runtime validation platform. Native reminder routing was reported working by the project owner; the project did not independently verify every reminder action.
- Windows and Linux package builds are provided for community testing. A successful CI build is not runtime validation.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned.

## [0.1.0-alpha.3] - 2026-12-03

This preview includes desktop lifecycle and shortcut reliability fixes.

### Fixed

- Allow global shortcuts to be changed repeatedly and restore the previous shortcut if registration or persistence fails.
- Complete the server handoff by focusing the OpenTodo window and destroying the local setup window.
- Destroy the local setup window on startup when a server is already configured.

## [0.1.0-alpha.2] - 2026-12-03

This early preview introduced the desktop shell and native desktop conveniences. It was not a claim of full OpenTodo feature parity.

### Added

- Desktop windows for connecting to an OpenTodo server and using its web client.
- Global Quick Add using OpenTodo's natural-language task entry.
- System tray and configurable global shortcuts for Quick Add and showing the main window.
- Forwarding of OpenTodo notifications to native desktop notifications.
- CI-built packages for macOS Apple silicon and Intel, Windows x64, and Linux x64.

### Known limitations

- macOS was the primary runtime validation platform; Windows and Linux packages had not yet been runtime-validated.
- macOS packages used ad-hoc signing and were not notarized. Windows packages were unsigned.
