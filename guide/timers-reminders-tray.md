# Timers, reminders, and tray

[User guide](README.md) · Next: [Settings and privacy](settings-and-privacy.md)

## Timers

**Time spent**, at the bottom of a task, is closed until you open it. It lists the time entries of the task, newest first, with their total. **Edit** changes the start, end, or note of a finished entry; **Delete** removes it and **Undo** puts it back for a few seconds. A running timer is shown but changed only by stopping it.

Start one with `y` on a task, with **⌘ T** on a search result, or with `>t` in Quick Add. Stop it with the same key, with `>s`, or from the tray panel. Timers are OpenTodo's own, so they also show in the web app.

The running timer appears beside the tray icon on macOS and in the icon's tooltip on Windows. You can turn that off in Settings.

## Reminders

<img src="images/reminder.png" alt="A reminder card" width="372">

While the companion is running, a time reminder that comes due appears in its own card. The card does not take the keyboard from what you are typing.

| Choice | Result |
| --- | --- |
| **Done** | Completes the task; a habit that counts an amount gets its step added to today |
| **Start timer** | Starts timing it |
| **10 min**, **1 hour**, **Tomorrow 9:00** | Snoozes the reminder |
| **Dismiss** | Closes it |

Know the limits:

- Reminders are checked about once a minute.
- A repeating task you left open reminds you again on its later days. Your server (OpenTodo 1.17 or newer) decides when.
- Nothing is delivered while the app is closed or the computer is asleep. Afterwards, only reminders from the last 12 hours are brought up.
- Location reminders and operating-system notifications are not provided.
- If OpenTodo in your browser notifies you too, you will hear of it twice. Turn the card off in Settings if you prefer.

## Tray panel

<img src="images/tray.png" alt="The tray panel" width="420">

A left click on the tray icon opens overdue and today's tasks with the running timer. Complete or time a task with one click, open it, or undo a completion.

On Linux, desktop environments do not report the click: choose **Show Tasks** in the tray menu.

The menu (right click on macOS and Windows) offers Quick Add, Show Tasks, Open Planner, Open OpenTodo, Settings, and Quit.

Closing a window only hides it. **Quit** in the menu ends the app.

## When a new version exists

<img src="images/trayupdate.png" alt="The tray panel with an Update mark in its footer" width="420">

The tray panel shows an **Update** mark in its footer, the tray icon gets a dot, and the menu gets an entry. [Upgrading](getting-started.md#upgrade) says how to install it. Turning off version checks in [Settings](settings-and-privacy.md) removes all three.
