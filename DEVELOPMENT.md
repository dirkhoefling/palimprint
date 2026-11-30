# Developing Palimprint

## Prerequisites

- Node.js 20+ and npm
- Windows, macOS or Linux (development happens primarily on Windows)

## Setup & daily loop

```sh
npm install
npm run dev        # start the app with hot reload
npm run typecheck  # tsc over the main and renderer projects
```

Renderer changes (everything under `src/renderer`) hot-reload into the running app.
Changes to the **main process or preload** (`src/main`, `src/preload`, `src/shared`)
are *not* hot-reloaded — restart `npm run dev` to pick them up.

## Project layout

```
src/
  main/        Electron main process: windows, tray, hotkeys, capture,
               library, settings, OCR providers
  preload/     contextBridge API exposed to the renderer (window.api)
  renderer/    React UI — views for library, settings, about, the region
               overlay and the Konva-based editor
  shared/      types shared between main and renderer (AppSettings, Api, …)
scripts/       gen-icon.js (app icon), gen-licenses.js (license data)
resources/     static resources packaged with the app
```

Key editor files: `renderer/src/views/EditorView.tsx` (tools & canvas),
`renderer/src/editor-types.ts` (shape model), `renderer/src/svg.ts`
(SVG export/import round-trip — keep it in sync with new shape types).

## Building installers

```sh
npm run dist:win     # NSIS installer  → dist/
npm run dist:mac     # dmg
npm run dist:linux   # AppImage
```

Windows builds are unsigned by default; set `CSC_IDENTITY_AUTO_DISCOVERY=false`
if electron-builder attempts code-sign discovery. `dist/win-unpacked/` contains a
directly runnable build even when the installer step fails.

## Licenses / About page

After adding, removing or upgrading dependencies, regenerate the license data
(feeds the in-app About page **and** `THIRD-PARTY-NOTICES.md`):

```sh
node scripts/gen-licenses.js
```

If a new runtime dependency gets bundled into the renderer (check
`npm ls --omit=dev --all` for new transitive packages), add it to the
`PACKAGES` list in `scripts/gen-licenses.js` so it is attributed.
