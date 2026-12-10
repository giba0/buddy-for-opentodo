# Quick Add and notes

[User guide](README.md) · Next: [Planner and tasks](planner.md)

## Open and close

- **⌘⇧Space** on macOS, **Ctrl+Shift+Space** on Windows and Linux (you can change it).
- Or **Quick Add** in the tray menu.
- **Esc** closes it. Clicking elsewhere closes it too, unless it is pinned.

## Write a task

<img src="images/quickadd.png" alt="A line with date, project, label, and priority highlighted and shown as chips" width="760">

Type in plain words. What your OpenTodo server recognises is tinted in the line and listed as chips below it.

| You type | It means |
| --- | --- |
| `tomorrow`, `friday 10:00`, `3 Feb` | Do date and time |
| `deadline friday` | Deadline |
| `#Work` | Project |
| `@team` | Label |
| `p1` … `p4` | Priority, 1 highest |
| `+45m`, `+2h` | Estimate |

This is a summary. The parser is OpenTodo's own, so the [OpenTodo Quick Add reference](https://github.com/OpenTodoApp/OpenTodo/blob/main/docs/quick-add.md) describes the full syntax; what your server version supports is what you get. If something has no chip, it stays in the title.

Type `#` or `@` to pick a project or label from a list. The calendar, flag, folder, and tag buttons write the same words for you.

| Key | Action |
| --- | --- |
| **Enter** | Add the task |
| **⌘ Enter** | Add it and open it in your browser |
| **Shift Enter** | Write a description in Markdown |

While you are writing the description, **⌘ Enter** adds the task and **⌘ Shift Enter** adds and opens it.

A task with a date gets the default reminder from your OpenTodo settings, as in the web app, unless the line sets its own reminder. Turn the default off in OpenTodo if you do not want it.

## Attachments

Choose **Attach**, paste, or drop files on the window: up to 10 files of 25 MB each (your server may set a lower limit). **Nothing is sent when you choose a file.** The file waits as a chip under the line, and it goes to OpenTodo when you press **Enter** (or the green button) to add the task or note. Remove the chip with its **×** to leave the file out. Files upload after the task is created. If one fails, the task is kept and you can retry or skip the missing files.

## Dictate

Choose the microphone, or press **⌘⇧D**, and say the task as you would type it: "Call Ana tomorrow at 9 #Home". Press **⌘⇧D** again, or the microphone, and the words are written into the line, where OpenTodo reads them as usual. **Esc** drops the recording instead. Phrases can last up to a minute.

The first time, your system asks to let Buddy use the microphone. The recording goes from Buddy to your OpenTodo server to be turned into text, which that server may do with a speech service it is set up with; Buddy keeps nothing. If your server has no speech to text, Buddy says so.

## Pin

The pin keeps the window open while you use other apps, for example to copy text. **⌘⇧P** toggles it. On macOS and Windows the window also stays while you drag a file towards it.

## Commands

Type `>` to see them.

<img src="images/commands.png" alt="The list of commands under the Quick Add line" width="760">

| Command | Does |
| --- | --- |
| `>n` | Write a note |
| `>d` | Add a line to today's note |
| `>a` | Add a line to a note, or to a task's note |
| `>f` | Find a task |
| `>t` | Start a timer on a task of yours, or on a new one |
| `>s` | Stop the running timer |
| `>p` | Open the Planner |
| `>gt` `>gu` `>gi` `>gs` | Go to Today, Upcoming, Inbox, or Settings |
| `>gh` | Switch workspace (with two or more) |

When you have two or more workspaces and a workspace other than your default is chosen, a task without a `#project` shows a notice such as "To Personal's Inbox": OpenTodo files it in the default workspace's Inbox. Add a `#project` to put it in that project's workspace.

## Notes

<img src="images/quicknote.png" alt="Quick Add on a note, with the title typed and the keys listed below" width="760">

Press the **New note shortcut** (**⌘ ⌥ Space** on a Mac, **Ctrl Alt Space** elsewhere; change it in Settings) to open Quick Add straight on a note, or type `>n` in Quick Add.

1. Write a title.
2. Press **Shift Enter** to write the body in Markdown, with live preview.
3. Choose projects and labels, and paste pictures if you like.
4. Save:

| Where you are | Save | Save and open |
| --- | --- | --- |
| Title | **Enter** | **⌘ Enter** |
| Body | **⌘ Enter** | **⌘ Shift Enter** |

Typed the wrong kind? **⌘ ⌥ X** turns the task you are typing into a note, and the same keys turn the note back into a task (**Ctrl Alt X** elsewhere). The title and the text come along. Files already attached stay where they are, so Buddy asks you to save first or remove them.

An unsaved note stays while the app is running. It is not written to disk, so quitting the app discards it.

## Today's note

<img src="images/dailynote.png" alt="The daily note in Quick Add: a line to type, the day's entries below it, and the files attached to the note" width="760">

Press the **Daily note shortcut** (**⌘ ⌥ J** on a Mac, **Ctrl Alt J** elsewhere; change it in Settings), or type `>d` in Quick Add. One line opens with today's note below it.

1. Write what you want to keep and press **Enter**. It is added to the end of the note with the time, as `- 14:32 your text`, and the line is ready for the next one.
2. **⌘ Enter** adds and closes. **Open** opens the note in OpenTodo. **Esc** closes.
3. At the end of the day, read the whole note: it is an ordinary note called `Daily · 2026-12-11`, made on the first entry of the day.

Paste (**⌘ V**), drop, or **Attach** files with an entry. **They are sent when you press Enter**, not when you choose them: until then they wait as chips under the line, with "Not sent yet", and the footer reads "Add with 2 files". Pictures appear in the note below the line; other files are attached to the note and named in the entry (`Attached: report.pdf`). A file alone, with no text, is added under its own name. Every file of the note is listed as a chip after **Attachments**, under the text; choose one to open the note in OpenTodo, or press its **×** to remove the file from the note. Buddy asks first ("Remove … from OpenTodo?"), because OpenTodo cannot take it back; the line that mentions the file stays in the text.

Before writing the entry, Buddy reads the files back from the server and adds the entry only if it kept every one. If it did not, the entry is not written and the message names the file; press Enter to try again.

A task you were typing becomes the entry when you press the shortcut. Buddy finds the note by its title, so if you rename it, the next entry starts a new one. For one note per idea, use the New note shortcut instead.

## Add a line to a note

Type `>a` and some words from the title of a note or an open task, choose it with the arrows and **Enter**, then write the line and press **Enter**. OpenTodo adds it at the end without replacing anything, so it is safe even when the note is open elsewhere. The line stays ready for another until you press **Esc**. For a task, the line goes to the task's own note, its description. If many lines are still waiting to be merged, Buddy asks you to open it in OpenTodo first.

## Find a task

<img src="images/find.gif" alt="Searching with >f and moving through the results" width="760">

Type `>f` and some words from a title or description. Accents are ignored. Completed tasks are hidden unless you enable them in Settings.

| Key | Action |
| --- | --- |
| **↑ ↓** | Choose a result |
| **Enter** | Open it here |
| **⌘ Enter** | Open it in your browser |
| **⌘ T** | Start its timer |

<img src="images/search.png" alt="Search results for the word demo" width="760">

In the task you opened, **⌘ ⌫** moves it to the OpenTodo Trash with its subtasks. Back in the results, **Undo** brings it back.

The task list is fetched when search opens and is kept only in memory.
