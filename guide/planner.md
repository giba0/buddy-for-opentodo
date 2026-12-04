# Planner and tasks

[User guide](README.md) · Next: [Keyboard](keyboard.md)

Open the Planner with `>p` in Quick Add, or **Open Planner** in the tray menu. It grows out of the Quick Add window; drag it where you like. **Esc** returns to Quick Add.

<img src="images/today.png" alt="The Today view" width="860">

## Views

| View | Keys | Shows |
| --- | --- | --- |
| Today | `g t` | Overdue tasks, today's tasks, and what you finished today |
| Upcoming | `g u` | What is ahead, grouped by day |
| Inbox | `g i` | Tasks without a project |

<img src="images/upcoming.png" alt="The Upcoming view grouped by day" width="860">

**Move all to today** reschedules overdue tasks at once. Repeating tasks are left alone, so their rule is not disturbed.

The list is read when you open it, kept in memory, and released when you close it. Very large lists are cut to keep the window light; the full list is always in OpenTodo.

## Work on a task from the list

<img src="images/planner.gif" alt="Completing a task and switching views from the keyboard" width="860">

Move with `j` and `k`, then press a [key](keyboard.md#tasks-in-a-list): `c` completes, `1`–`4` set the priority, `s` schedules, `m` moves to a project. **⌘ Z** undoes a completion.

<img src="images/edit.gif" alt="Changing priority, project, and date" width="860">

When a picker is open, just type to filter it. The date picker also accepts written dates such as `next monday`.

## The task screen

Press **Enter** on a task.

<img src="images/task.png" alt="A task with its description and properties" width="860">

You can change the title, description, do date and time, priority, labels, project, and deadline; add files and links; start or stop its timer; and complete or reopen it. **⌘ O** opens it in OpenTodo.

Subtasks, comments, reminders, repetition rules, and deletion stay in OpenTodo. Some changes to repeating tasks are not offered here for the same reason.

If a description changed on the server while you were editing, the companion does not overwrite it silently.
