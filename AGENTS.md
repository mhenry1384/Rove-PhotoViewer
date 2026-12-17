# Rove PhotoViewer

Read and follow the shared rules in [../../dotfiles/AGENTS.md](../../dotfiles/AGENTS.md) first (git, release builds, version bumps, installers, debug builds). This file only has what is specific to this project.

## What this is

A Windows desktop photo viewer built with Tauri v2 (Rust backend) + Vite (vanilla JS frontend, no framework). It's meant to replace the default Windows Photo Viewer: it's registered as the file-association handler for JPG/PNG/GIF/WebP/AVIF/HEIC (and MP4 video), opens directly to the double-clicked file, and lets you arrow through the rest of that folder.

## Commands

- `pnpm dev` — Vite dev server only (frontend hot-reload in a browser tab; no Tauri window, no Rust commands available).
- `pnpm tauri dev` — full dev run: starts Vite and launches the actual Tauri window with hot reload. To simulate opening a file via file association, pass a path after `--`: `pnpm tauri dev -- "C:\path\to\file.jpg"`.
- `pnpm build` — Vite production build only, writes `dist/`.
- `pnpm tauri build` — full release build: compiles Rust in release mode, then produces NSIS (`.exe`) and MSI installers under `src-tauri/target/release/bundle/`.
- `cargo check` / `cargo build` (run from `src-tauri/`) — fast Rust-only compile check without going through the Tauri CLI or bundling.
- `pnpm bump-version` — increments the app version (see below).

There is no test suite, linter, or formatter configured in this repo.

### Release builds

Do release builds with `pnpm release` ([scripts/release.ps1](scripts/release.ps1)). It runs `pnpm tauri build --no-bundle`, which produces only `src-tauri/target/release/photo-viewer.exe`.

### The release exe *is* the installed app

The user's Start menu shortcut (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Rove PhotoViewer.lnk`) and the file-association open commands (`HKCU\Software\Classes\{JPEG,PNG,GIF,WebP,AVIF,HEIC} Image\shell\open\command`, `MP4 Video\shell\open\command`, plus `Applications\photo-viewer.exe`) point directly at `src-tauri\target\release\photo-viewer.exe`, so every release build immediately becomes the app they use. Windows locks a running exe, so a build fails if a viewer is open. `pnpm release` handles that: it closes any running instance of that exe, builds, then relaunches each closed instance with the same file it had open. Running an installer would repoint the shortcut and associations back at `%LOCALAPPDATA%\Rove PhotoViewer\`, which is one more reason not to run installers.

### Versioning

Version scheme: single integer (`vN`, stored as `N.0.0`); the frontend displays only the major component. Bump with `pnpm bump-version`, which keeps `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` in sync.

### File associations: `scripts/register.ps1`

`bundle.fileAssociations` in `src-tauri/tauri.conf.json` is only written to the registry when a generated installer is *run*, and we don't run installers. Instead, [scripts/register.ps1](scripts/register.ps1) writes the same ProgIds (`JPEG Image`, ..., `MP4 Video`), `OpenWithProgids`, `Applications\photo-viewer.exe\SupportedTypes` and a `RegisteredApplications` entry into HKCU, all pointing at the release exe. When you add a file type, add it to both `tauri.conf.json` and the script, then re-run the script (`powershell -ExecutionPolicy Bypass -File scripts\register.ps1`).

## Architecture

**Frontend** (`src/main.js`, vanilla JS, single file, no framework): renders one `<img>` or `<video>` (whichever `media` points at; zoom/pan applies to it) and a filename/counter info bar (markup in `index.html`, styles in `src/styles.css`). All backend interaction goes through `invoke()`/`convertFileSrc()` from `@tauri-apps/api`.

**Backend** (`src-tauri/src/`): `main.rs` is a one-line entry point that calls `photo_viewer_lib::run()`; almost all logic lives in `lib.rs` (the crate is named `photo_viewer_lib` and built as `staticlib`/`cdylib`/`rlib`).

### Startup / navigation flow

- Windows passes the double-clicked file path as `argv[1]`. `run()` reads this once at startup into `AppState.initial_file`.
- Frontend calls `get_initial_file` once, then `get_images_in_folder(folder)` to get every JPG/PNG/GIF/WebP/AVIF/HEIC/HEIF/MP4 sibling in that same directory, sorted case-insensitively — this list (`images` in `main.js`) is the whole navigation model.
- Arrow keys call `navigate(delta)`, which wraps the index modulo `images.length` in both directions.
- Delete calls `trash_file` (via the `trash` crate — recoverable, not a permanent delete) and reindexes; Escape calls `cleanup_temp_files` then closes the window (`core:window:allow-close` permission, granted in `src-tauri/capabilities/default.json`).
- Ctrl+P / the printer button (photos only) prints through WebView2's own print preview (`window.print()`). The page itself is hidden in `@media print`; only `#print-image`, a copy of the displayed photo fitted to the page, prints, and `printPhoto` sets `@page` to landscape or portrait to match the photo. HEIC prints from its 2048px converted JPEG.

### Video (MP4)

- Played by WebView2's own `<video>` straight from the asset protocol (which handles range requests), so only codecs WebView2 decodes work: H.264 always; HEVC only if the machine has HEVC Video Extensions / hardware support.
- The info bar swaps the zoom controls for video controls: play/pause, seek slider, speed menu (`SPEEDS`, kept across videos for the session) and a screenshot button. Keys: Space play/pause, `,`/`.` frame step (1/30 s; the real frame rate isn't exposed), `[`/`]` speed, `S` screenshot.
- Screenshots: the frame is drawn to a canvas at full resolution and PNG-encoded in JS, then sent as a raw IPC body to `save_screenshot`, which writes `<video stem> <time>.png` next to the video. The `<video>` needs `crossorigin="anonymous"` (the asset protocol sends CORS headers) or the canvas is tainted and can't be exported.
- `additionalBrowserArgs` in `tauri.conf.json` adds `--autoplay-policy=no-user-gesture-required` so a double-clicked video starts with sound; it replaces wry's default args, so keep those (`--disable-features=...`) in the string too.

### HEIC/HEIF support

WebView2 can't render HEIC natively, so it's decoded on the Rust side using the Windows Imaging Component (WIC) via the `windows` crate — this depends on the OS having the "HEIF Image Extensions" codec installed (present by default on most Windows 10/11 installs, but not guaranteed). The `image` crate is only used to re-encode the decoded pixels as JPEG, not to decode HEIC itself.

- `get_display_path(file_path)` is the single chokepoint the frontend calls before displaying anything: for HEIC/HEIF it converts (or reuses a cached conversion) and returns a JPEG path; for everything else it returns the path unchanged (WebView2 decodes JPG/PNG/GIF/WebP/AVIF itself).
- Conversions are cached in a per-process temp directory (`%TEMP%\photo_viewer_<pid>`), keyed by a hash of the original file path (`temp_path_for`) — same source file never gets converted twice in one run.
- Photos are downscaled to `HEIC_MAX_DIM` (2048px on the long edge) during decode to keep conversion fast on high-res sensor images.
- `prefetch_display_paths` is called after every navigation with the next 10 images in the folder (see `PREFETCH_COUNT` in `main.js`); these are queued to a single dedicated background thread (`PREFETCH_TX`/`mpsc` channel) rather than converted inline, because concurrent WIC calls across threads are unsafe. On-demand conversion in `get_display_path` itself still runs synchronously on the invoking command thread.
- `cleanup_temp_files` wipes that process's temp directory; it's invoked on Escape/window-close but nothing removes it if the process is killed abnormally.

### Config notes

- `assetProtocol.scope` in `tauri.conf.json` is intentionally wide open (`["**"]`) so `convertFileSrc` can serve both original image paths and the temp HEIC-conversion cache. Don't narrow this without accounting for the temp directory.
- `security.csp` is `null` (disabled).
