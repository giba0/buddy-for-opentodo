# Application Icon

The Buddy for OpenTodo icon is generated from `buddy-app-icon.svg`. It is a modified version of the OpenTodo brand mark, changed on 2026-12-05: the tray was widened and given a face. Like the original, it is distributed under the AGPL-3.0 license, not under the repository's MIT license; the corresponding license text is included as `LICENSE-OpenTodo.txt`.

The OpenTodo press kit says the mark is free to use, share, and adapt under AGPL-3.0: <https://open-todo.app/press-kit/>.

This repository is an independent, unofficial desktop companion. The resemblance identifies the service it connects to and does not imply affiliation or endorsement.

Regenerate platform icon assets with:

```sh
npm run tauri -- icon src-tauri/icons/buddy-app-icon.svg --output src-tauri/icons
```

The macOS menu bar uses `tray-icon.svg` and its 44-pixel rendering `tray-icon.png` as an alpha-based template image. Keep the background transparent so macOS can draw it white or black to match the menu bar. Windows and Linux use the full-color application icon. Regenerate the template with:

```sh
npm run tauri -- icon src-tauri/icons/tray-icon.svg --png 44 --output /tmp/buddy-tray
cp /tmp/buddy-tray/44x44.png src-tauri/icons/tray-icon.png
```
