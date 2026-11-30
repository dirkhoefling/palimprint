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

## Releasing

Releases are built by GitHub Actions (`.github/workflows/release.yml`) on Windows,
macOS and Linux runners and attached to a **draft** GitHub release.

1. Commit everything that belongs in the release and push `main`.
2. Work out the version: `<major>.<minor>` from `package.json` plus the commit count
   (`git rev-list --count HEAD`), e.g. `1.0.5`.
3. Tag and push the tag:

   ```sh
   git tag v1.0.5
   git push origin v1.0.5
   ```

4. Wait for the *Release* workflow, then open the draft under *Releases*, edit the
   generated notes and click **Publish release**.

The workflow fails if the tag does not match the computed version, so a release
can never carry a version that differs from the app's About page. To bump
major/minor, change `version` in `package.json` (keep the patch at `0`).

Installers are unsigned: Windows shows a SmartScreen warning on first launch
(*More info → Run anyway*); macOS requires allowing the app in *System Settings →
Privacy & Security*. The macOS build is Apple Silicon only (`macos-latest`).

## Licenses / About page

After adding, removing or upgrading dependencies, regenerate the license data
(feeds the in-app About page **and** `THIRD-PARTY-NOTICES.md`):

```sh
node scripts/gen-licenses.js
```

If a new runtime dependency gets bundled into the renderer (check
`npm ls --omit=dev --all` for new transitive packages), add it to the
`PACKAGES` list in `scripts/gen-licenses.js` so it is attributed.
