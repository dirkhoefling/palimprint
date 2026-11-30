# Palimprint

**Hotkey-driven screenshot capture and annotation with editable SVG documents.**

Capture a region or the full screen with a global hotkey, annotate it in a fast Konva-based
editor, and save it as an SVG that stays fully editable — every arrow, blur and speech bubble
can be moved or changed when you reopen it later. Flattened PNG export included.

![Palimprint editor with annotations: rectangle, arrow, numbered markers, speech bubble and a blur region](docs/screenshot-editor.png)

| Library | Hotkeys &amp; settings |
|---|---|
| ![Capture library with thumbnails](docs/screenshot-library.png) | ![Configurable capture hotkeys](docs/screenshot-settings.png) |

## Features

- **Global hotkeys** — freely configurable combinations, each bound to a capture mode
  (region / full screen) and an action (open editor / save silently)
- **Multi-monitor region picker** with pixel-accurate selection
- **Annotation editor** — rectangles, ellipses, arrows, lines, freehand pen, text (rotatable),
  speech bubbles with aimable tails, auto-numbered markers, emoji stamps, redaction blocks and
  **layer-aware blur** with adjustable strength
- **Layer control** — right-click any object to bring it forward or send it back
- **AI text extraction (OCR)** — drag over any part of a screenshot and get the text, powered by
  Claude, OpenAI, or any local CLI tool (e.g. an already-signed-in Claude Code — no API key needed)
- **Editable SVG documents** — saved captures are standard SVG files any viewer can render, with
  the full editor model embedded so reopening restores every layer losslessly
- **Library** with thumbnails, plus silent-capture-to-clipboard workflow
- **Tray app** with optional start-at-login (Windows, macOS and Linux)

## Installation

Grab the installer for your platform from the
[releases page](https://github.com/dirkhoefling/palimprint/releases), or build from source
(below). Development currently happens on Windows; Linux (AppImage) and macOS (dmg) builds
are produced by the same release pipeline but are less battle-tested.

**Uninstalling:** on Windows use *Settings → Apps → Installed apps → Palimprint → Uninstall*
(the installer registers a regular uninstaller); on macOS delete the app from *Applications*;
for the AppImage delete the file. Your captures in `Pictures/Palimprint` are kept.

## Usage

### Capturing

Default hotkeys (all configurable under *Hotkeys & Settings*):

| Hotkey | Action |
|---|---|
| `Ctrl+Shift+1` | Full screen → editor |
| `Ctrl+Shift+2` | Select region → editor |
| `Ctrl+Shift+3` | Select region → save silently to library (+ clipboard) |

> **Note:** The `PrintScreen` key cannot be used as a hotkey. Windows reserves it for its own
> screenshot handling (Snipping Tool) and never delivers it to other applications — the
> registration appears to succeed, but the key press never arrives.

### Editor

| Key | Tool |
|---|---|
| `V` | Select / move |
| `C` | Crop |
| `R` / `E` | Rectangle / ellipse |
| `A` / `L` / `P` | Arrow / line / freehand pen |
| `T` | Text (click existing text to move/resize, double-click to edit, rotate via handle) |
| `S` | Speech bubble (drag the round handle to aim the tail) |
| `N` | Auto-numbered marker (double-click to renumber) |
| `I` | Emoji stamp |
| `U` | Blur (blurs everything below it in the layer order; strength selectable) |
| `B` | Redaction block |
| `O` | Extract text via AI (see below) |

`Ctrl+Z`/`Ctrl+Y` undo/redo · `Ctrl+S` save SVG · `Ctrl+C` copy result to clipboard ·
right-click an object for layer ordering and delete.

**Save SVG** keeps the document editable; **Export PNG** writes a flattened image. Captures are
stored in `Pictures/Palimprint`.

### AI text extraction

Configure a provider under *Hotkeys & Settings → AI text recognition*:

- **Claude (Anthropic API)** or **OpenAI (API)** — paste your API key, optionally pick a model.
- **Local CLI** — no API key: runs an installed, already-authenticated command-line tool.
  The default command uses [Claude Code](https://claude.com/claude-code)
  (`claude -p "…{image}…"`), but any tool that accepts an image path and prints text works —
  including fully offline OCR like Tesseract.

**Privacy:** only the image region you select is transmitted, and only to the provider you
configured. The app sends nothing anywhere else. API keys are stored locally in your user
profile, encrypted with the operating system's credential protection (DPAPI on Windows,
Keychain on macOS, the secret service / KWallet on Linux).

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org) *(application pending - current releases are
unsigned)*.

- Committers and reviewers: [Dirk Höfling](https://github.com/dirkhoefling)
- Approvers: [Dirk Höfling](https://github.com/dirkhoefling)

Signed binaries are built only by the [release workflow](.github/workflows/release.yml) from
the source code in this repository, and every signing request is approved manually.

**Privacy policy:** this program will not transfer any information to other networked
systems unless specifically requested by the user or the person installing or operating it.
The only network feature is the optional AI text extraction: when you use it, the selected
image region is sent to the provider you configured, under that provider's privacy policy
([Anthropic](https://www.anthropic.com/legal/privacy), [OpenAI](https://openai.com/policies/privacy-policy)
or the CLI tool you chose).

## Development

```sh
npm install && npm run dev
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for the project layout, build instructions
and contributor notes.

## License

[MIT](LICENSE) © 2026 Dirk Höfling.

All third-party components are MIT/Apache-2.0 licensed — the complete license and
copyright texts are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and viewable
in the app under *About*.
