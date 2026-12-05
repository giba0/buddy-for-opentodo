# Settings and privacy

[User guide](README.md) · Next: [Troubleshooting](troubleshooting.md)

Open Settings with `g s`, `>gs`, or the tray menu.

<img src="images/settings.png" alt="The settings page" width="860">

| Setting | What it does |
| --- | --- |
| **OpenTodo account** | Shows the connected server; open OpenTodo or change the account |
| **Quick Add shortcut** | The global shortcut for Quick Add |
| **Open OpenTodo shortcut** | The global shortcut that opens your browser |
| **Tasks in the tray menu** | How often the tray panel updates (1, 5, 15, or 30 minutes), or do not show tasks |
| **Reminders** | Show the reminder card |
| **Running timer** | Show it beside the tray icon |
| **Search** | Include completed tasks |
| **New versions** | Check once a day for a newer release, check now, or open its download page |

To record a shortcut, choose **Change shortcut** and press it. It must include a modifier key other than Shift alone.

## New versions

While it runs, Buddy asks GitHub once a day for the latest releases of this project. When there is a newer one, **Update available** appears in the Planner, in Settings, and in the tray menu. It opens the release page; you download and install it yourself.

The request carries no token, server address, or task data. As with any web request, GitHub sees your IP address, and the request names the app (`buddy-for-opentodo`). Clear **Check for new versions** in Settings to turn it off.

## What is stored on your computer

| Item | Where |
| --- | --- |
| API token | Your operating system's credential store |
| Server address and settings | Small files in the app's configuration folder |
| Tasks, projects, labels, search results | In memory only |
| Unsaved note or text | In memory only; quitting discards it |

There is no task database, offline queue, or copy of your workspace.

## What is sent, and to whom

The companion talks to **your OpenTodo server** over HTTPS, using your token. The project runs no server of its own and adds no analytics. The one other connection is the [check for new versions](#new-versions), which you can turn off. Links you open go to your default browser.

The token is read only by the native part of the app. It is never given back to the window you type in, written to a settings file, put in a URL, or logged. Requests that carry it do not follow redirects.
