# OpenTodo Application Icon

The application icon is generated from `opentodo-app-icon.svg`, adapted from the OpenTodo favicon and brand mark. The asset is distributed under the OpenTodo project's AGPL-3.0 license; the corresponding license text is included as `LICENSE-OpenTodo.txt`.

The official OpenTodo press kit describes the mark as free to use, share, and adapt under AGPL-3.0: <https://open-todo.app/press-kit/>.

This repository is an independent, unofficial desktop client. Use of the OpenTodo mark identifies the service this client connects to and does not imply affiliation or endorsement.

Regenerate platform icon assets with:

```sh
npm run tauri -- icon src-tauri/icons/opentodo-app-icon.svg --output src-tauri/icons
```

The macOS menu bar uses `tray-icon.svg` and `tray-icon.png` as an alpha-based template image. Keep the background transparent so macOS can render the mark for the active menu bar appearance. Windows and Linux continue to use the full-color application icon.
