# Getting started

[User guide](README.md) · Next: [Quick Add and notes](quick-add.md)

## Before you begin

You need:

- an OpenTodo server reachable over **HTTPS**, or over plain HTTP [on your own network](#plain-http-on-your-own-network);
- an account that does **not** use end-to-end encryption;
- an internet connection.

## Install

Download a file from the [latest release](https://github.com/giba0/buddy-for-opentodo/releases/latest). Only download from that page.

### macOS

1. Choose `…_aarch64.dmg` for Apple silicon, or `…_x64.dmg` for Intel.
2. Open it and drag the app to **Applications**.
3. Open the app. macOS will most likely say "Apple could not verify “Buddy for OpenTodo.app” is free of malware" and refuse to open it. This is expected; see below.

#### Why macOS warns, and how to open the app

The builds are signed ad hoc, not with an Apple Developer ID, and they are not notarized (sent to Apple for an automatic malware check). Every file downloaded through a browser is marked as quarantined, and macOS blocks a quarantined app that Apple has not checked. Each new version is a new binary, so expect the warning again after an update. It does not mean the file is damaged, but it does mean macOS cannot vouch for it: download only from the [latest release](https://github.com/giba0/buddy-for-opentodo/releases/latest).

Either way opens the app once; macOS then remembers your choice for that version.

- **In System Settings:** choose **Done** on the warning, open **System Settings → Privacy & Security**, scroll to the message about Buddy for OpenTodo, choose **Open Anyway**, and confirm.
- **In Terminal:** remove the quarantine mark, then open the app as usual.

  ```
  xattr -dr com.apple.quarantine "/Applications/Buddy for OpenTodo.app"
  ```

  Run this only for a file you downloaded from the release page above. It switches off a macOS safety check for that app.

The app lives in the menu bar and has no Dock window of its own.

### Windows

1. Choose `…_x64-setup.exe`, or `…_x64_en-US.msi` for managed installs.
2. The installer is unsigned. If SmartScreen appears, choose **More info → Run anyway**.

The app lives in the notification area. Windows may hide the icon behind the **^** arrow.

### Linux

- **AppImage:** `chmod +x Buddy*_amd64.AppImage`, then run it.
- **Debian and Ubuntu:** `sudo apt install ./Buddy*_amd64.deb`
- **Fedora and similar:** `sudo dnf install ./Buddy*.x86_64.rpm`

The tray icon needs a desktop environment with status icon support. Some, such as GNOME, need an extension for it. A token is stored through your desktop's secret service, so a keyring must be available.

## Create an API token

1. In OpenTodo, open **Settings → Integrations → API tokens**.
2. Create a token with **full access**. The companion has to create and change tasks.
3. Copy it. It starts with `ot_`.

Treat the token like a password. Do not paste it into issues, chats, or screenshots.

## Connect

The account page opens on first launch.

<img src="images/connect.png" alt="The account page asking for the server address and the API token" width="860">

1. Enter your server address, for example `https://todo.example.com`.
2. Paste the token.
3. Choose **Verify and connect**.

The window stays open while you fetch the token from your browser.

### Plain HTTP on your own network

A server on your own network may be reached without HTTPS: `localhost`, a private address such as `http://192.168.1.4:8080`, or a name ending in `.local`. The account page warns you and asks you to confirm, because anyone on that network can read the token, which gives full access to your account. Any other address needs HTTPS.

## Your first task

Press **⌘⇧Space** (macOS) or **Ctrl+Shift+Space** (Windows and Linux). Type `Water the plants tomorrow` and press **Enter**.

<img src="images/capture.gif" alt="Adding a task from Quick Add" width="760">

If the shortcut does nothing, another app may be using it: choose a different one in [Settings](settings-and-privacy.md), or open Quick Add from the tray menu.

## Upgrade

From `0.4.1-alpha.1`, Buddy tells you when a [newer release](settings-and-privacy.md#new-versions) exists. On macOS, Windows, and the Linux AppImage, **Install and restart** in Settings installs it when you press it. With a deb or rpm package, or to reach `0.7.0-alpha.1`, the first version that has the button, quit the app and install the new version over it. Your account and settings are kept.

### Coming from OpenTodo Desktop

Previews up to `v0.3.0-alpha.1` were named **OpenTodo Desktop** and used a different app identifier. Buddy is installed as a new application: quit and uninstall OpenTodo Desktop, install Buddy, then connect your server again and set your shortcuts and preferences. The old app can leave behind a settings folder and credential-store entries under the name `dev.local.opentodo.desktop`; delete them by hand and revoke the old API token.

Coming from `v0.1.0-alpha.9` or earlier? That was a different application containing the whole web client. Its unsynchronized data is **not** imported. Confirm that your changes reached the server before removing it.

## Uninstall

[Sign out](settings-and-privacy.md#sign-out) first, which removes your token. Quit the app from its tray menu, then remove it the usual way for your system. Two things can remain, and you can delete them by hand:

- the settings folder, named `io.github.giba0.buddy` inside your user configuration directory;
- the entries named `io.github.giba0.buddy` and `io.github.giba0.buddy.metadata` in your credential store.

Revoke the API token in OpenTodo if you no longer use it.
