# Settings and privacy

[User guide](README.md) · Next: [Troubleshooting](troubleshooting.md)

Open Settings with `g s`, `>gs`, or the tray menu.

<img src="images/settings.png" alt="The settings page" width="860">

| Setting | What it does |
| --- | --- |
| **OpenTodo account** | Shows the connected server and whether it answers, with its version; open OpenTodo or change the account |
| **New task shortcut** | The global shortcut for Quick Add |
| **New note shortcut** | The global shortcut that opens Quick Add on a new note |
| **Daily note shortcut** | The global shortcut that adds a line to today's note |
| **Open OpenTodo shortcut** | The global shortcut that opens your OpenTodo |
| **Open OpenTodo in** | The [installed app](#opening-opentodo), if there is one, or your default browser |
| **Week starts on** | Monday or Sunday, for the [calendar](planner.md#calendar) |
| **Length of a day** | The hours planned time is shown against |
| **Tasks in the tray menu** | How often the tray panel updates (1, 5, 15, or 30 minutes), or do not show tasks |
| **Reminders** | Show the reminder card |
| **Running timer** | Show it beside the tray icon |
| **Search** | Include completed tasks |
| **New versions** | Check once a day for a newer release, check now, install it, or open its download page |

**Appearance and clock** have no setting here. Buddy follows your system's light or dark appearance, and shows times of day in the 12-hour or 24-hour format chosen in OpenTodo. When your server does not send that choice yet, the clock of your system decides. Buddy reads it when it starts and then at most every 15 minutes, so a change in OpenTodo can take that long to show; restarting Buddy shows it at once.

<img src="images/week-dark.png" alt="The week in the dark appearance" width="860">

<img src="images/quickadd-dark.png" alt="Quick Add in the dark appearance" width="560"> <img src="images/tray-dark.png" alt="The tray panel in the dark appearance" width="180">

To record a shortcut, choose **Change shortcut** and press it. It must include a modifier key other than Shift alone.

## Opening OpenTodo

**Open OpenTodo** and task links use the web app you installed for your server, when Buddy finds one:

| System | Installed app Buddy recognises |
| --- | --- |
| macOS | A Safari web app (**File → Add to Dock**) |
| Windows | An app installed with Microsoft Edge |
| Linux | None yet; the default browser is used |

Otherwise, or if the app cannot be started, the link opens in your default browser. Apps installed with Chrome or other browsers are not recognised. On Windows, if the app is already open, a second window appears. The way Buddy asks Edge for a particular page is not a documented interface, so an Edge update could make the app open on its home screen; choose **Default browser** if that happens.

To find the app, Buddy reads the web apps in your `Applications` folder on macOS, or the list of installed packages on Windows. Nothing about them leaves your computer.

## New versions

While it runs, Buddy asks GitHub once a day for the latest releases of this project. When there is a newer one, **Update available** appears in the Planner, in Settings, and in the tray menu, a small **Update** mark appears in the tray panel, and a dot marks the tray icon. **Install and restart** in Settings downloads the update, checks its signature, installs it, and restarts Buddy; nothing is installed until you press it. It is offered on macOS, Windows, and the Linux AppImage; with a deb or rpm package, or if it fails, **Download page** opens the release page and you install it yourself. The first version that has this button has to be installed by hand once. Installing and restarting reads one more file from this project's GitHub release, `latest.json`, and the update itself; nothing about you or your tasks is sent.

The request carries no token, server address, or task data. As with any web request, GitHub sees your IP address, and the request names the app (`buddy-for-opentodo`). Clear **Check for new versions** in Settings to turn it off.

## API tokens

**Show tokens**, in Settings, lists what has access to your account: each token's name, what it may do (*Full access*, *Read only*, *Assistant*), and when it was last used, with the one this app uses marked *This app*. **Revoke…** and then **Revoke** end another token at once, which also disconnects an AI app that used it. Buddy cannot revoke the token it uses, because that would sign it out: use **Sign out** for that. New tokens are created in OpenTodo, which asks you to confirm it is you. The list is read only when you ask for it and is not kept.

## Sign out

Under **OpenTodo account**, a line says whether the server answers, which version it reports, and how long it took. Buddy asks your server's public health address (`/api/v1/health`) when Settings opens and when you press **Check again**. No account, token, or task is sent.

**Sign out…** under **OpenTodo account** removes the token and the account from this computer, after a confirmation. It also forgets the server address, your Favourites, the workspace shown, and the folded and hidden items; preferences such as shortcuts and the week start stay. The token itself keeps working until you revoke it in OpenTodo under **Settings → Integrations → API tokens**.

## What's new

After an update, Buddy shows once what changed, with a short silent clip for each item. It comes with the app, so nothing is downloaded to show it. **Skip** or **Escape** closes it, and **Settings → Help and feedback → What's new** shows it again. A new installation does not show it.

![The What's new screen](images/whatsnew.png)

## What is stored on your computer

| Item | Where |
| --- | --- |
| API token | Your operating system's credential store |
| Server address and settings | Small files in the app's configuration folder |
| Calendar choices: last view, hidden calendars, what is shown and its colours, length of the Plan, week start, length of a day | The app's web view storage |
| Workspace choice: the one last shown, or All workspaces | The app's web view storage |
| Sidebar choices and Favourites (identifiers of projects and labels) | The app's web view storage |
| Tasks, projects, labels, search results, calendar events | In memory only; project and label names for up to five minutes after they are read |
| Unsaved note or text | In memory only; quitting discards it |

There is no task database, offline queue, or copy of your workspace.

## What is sent, and to whom

The companion talks to **your OpenTodo server** using your token, over HTTPS (or plain HTTP if you chose it for a server on your own network, which anyone on that network can read). The project runs no server of its own and adds no analytics. The only other connections go to this project's GitHub releases, to [check for new versions](#new-versions) and, when you ask, to install one; you can turn both off. Links you open go to your default browser.

When you dictate in Quick Add, the recording is sent to your server to be turned into text, and dropped as soon as the words come back. Buddy asks your system for the microphone only then, and listens only between your two presses.

While the [calendar](planner.md#calendar) is open, Buddy reads from your server the tasks, the events of your other calendars, and the coming dates of repeating tasks for the days on screen.

The token is read only by the native part of the app. It is never given back to the window you type in, written to a settings file, put in a URL, or logged. Requests that carry it do not follow redirects.
