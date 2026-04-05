# AGENTS.md — Video Downloader Chrome/Edge Extension

## Project Overview

This is a **Chrome/Edge browser extension** (Manifest V3) that detects and downloads videos from any website. It supports:
- HTML5 `<video>` elements (direct `.mp4`, `.webm`, `.ogg` sources)
- HLS streams (`.m3u8` manifests)
- DASH streams (`.mpd` manifests)
- Embedded players (YouTube, Vimeo, Dailymotion — via network interception)
- Blob URLs (intercepted via injected content scripts)

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Language | TypeScript (strict mode) |
| Build | Webpack 5 |
| Extension API | Chrome Extensions Manifest V3 |
| Styling | Plain CSS (no frameworks) |
| Testing | Playwright (E2E via MCP) |
| Package Manager | npm |

## Architecture

```
src/
├── manifest.json           # MV3 manifest — permissions, content scripts, service worker
├── background/
│   └── service-worker.ts   # Background service worker — network interception, state mgmt
├── content/
│   ├── content.ts          # Content script — DOM scanning, message passing
│   └── injected.ts         # Page-context script — fetch/XHR interception, blob capture
├── popup/
│   ├── popup.html          # Extension popup UI
│   ├── popup.ts            # Popup logic — display detected videos, trigger downloads
│   └── popup.css           # Popup styles
├── utils/
│   ├── video-detector.ts   # Core video detection logic
│   ├── hls-parser.ts       # HLS manifest parser
│   ├── dash-parser.ts      # DASH/MPD manifest parser
│   └── download-manager.ts # Download orchestration
├── types/
│   └── index.ts            # Shared TypeScript interfaces and types
└── icons/                  # Extension icons (16, 48, 128px)
```

## Key Design Decisions

1. **Manifest V3**: Required for Chrome Web Store. Uses service workers (not background pages).
2. **Three-layer detection**: Background (network headers) + Content (DOM) + Injected (page context) for maximum coverage.
3. **Message passing**: Content ↔ Background via `chrome.runtime.sendMessage`. Injected → Content via `window.postMessage`.
4. **No external dependencies for core**: Only `m3u8-parser` for HLS. DASH is parsed manually.
5. **Badge count**: Extension icon badge shows number of detected videos on current tab.

## How to Build & Test

```bash
npm install          # Install dependencies
npm run build:dev    # Development build (with source maps)
npm run build        # Production build (minified)
npm run dev          # Watch mode for development
```

Load the extension:
1. Open `chrome://extensions` or `edge://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked" → select the `dist/` folder

## Code Conventions

- Use `const` by default, `let` only when reassignment is needed. Never `var`.
- All exported functions must have explicit return types.
- Use descriptive variable names. No single-letter variables except loop counters.
- Error handling: Always wrap chrome API calls in try/catch. Log errors with `console.error`.
- Message types: Use the `MessageType` enum from `src/types/index.ts` for all message passing.
- Prefer `async/await` over `.then()` chains.

## File Naming

- Source files: `kebab-case.ts`
- Types/interfaces: `PascalCase`
- Functions/variables: `camelCase`
- Constants: `UPPER_SNAKE_CASE`

## Important Patterns

### Adding a new video source type
1. Add detection logic in `src/utils/video-detector.ts`
2. Add a new `VideoSourceType` in `src/types/index.ts`
3. If it requires network interception, add URL pattern matching in `src/background/service-worker.ts`
4. If it requires DOM scanning, add selector logic in `src/content/content.ts`

### Adding a new site-specific handler
1. Create `src/content/sites/<sitename>.ts`
2. Register it in `src/content/content.ts` based on `window.location.hostname`
3. Add any special network patterns to the background service worker

## Common Pitfalls

- **Service worker lifecycle**: Service workers can be terminated at any time. Don't store state in global variables — use `chrome.storage.session`.
- **Content script isolation**: Content scripts run in an isolated world. To access page JS objects (like video player APIs), inject a script into the page context via `injected.ts`.
- **CORS**: Extensions can't bypass CORS for fetch in content scripts. Use `chrome.runtime.sendMessage` to delegate fetches to the background service worker which has broader permissions.
- **Blob URLs**: Can only be accessed from the same origin. The injected script must capture blob URLs before they're revoked.

## Testing

E2E tests use Playwright via MCP server (`.vscode/mcp.json`). Test files live in `tests/e2e/`.
- Test against known video hosting pages
- Verify popup UI shows detected videos
- Verify download triggers work
- Primary test URL: `https://ramoflix.net/margin-call/`

### Playwright MCP Constraints
- Extension ID: loaded dynamically (check console logs for `[VideoDownloader]` prefix)
- **NEVER** navigate to `chrome-extension://` URLs — breaks the MCP session permanently
- Use `browser_evaluate` and `browser_console_messages` to inspect extension state
- Remove ad overlays before interacting with page elements

## Known Issues & Solutions

### Blob URL Downloads
- `blob:` URLs are origin-scoped — the background service worker CANNOT download them directly
- Solution: Send `CAPTURE_BLOB` message to the content script (same origin), which reads the blob via `fetch()` → `FileReader.readAsDataURL()`, then returns the data URL for download
- Fallback: If blob capture fails, try downloading the HLS stream detected on the same tab
- YouTube/Vimeo blob URLs CANNOT be downloaded (DRM) — filter them out in popup

### HLS Stream Downloads
- `.m3u8` files are playlists, not videos — downloading the m3u8 file alone is useless
- Solution: Parse the m3u8 → fetch all `.ts` segments → concatenate into single file → download as `.ts`
- Master playlists have variants (quality levels) → pick highest bandwidth variant first
- The merged `.ts` file can be played in VLC or converted to `.mp4` with ffmpeg

### Large File Downloads (>100MB) — Critical Architecture
Service workers have severe limitations for large binary data:
1. **`URL.createObjectURL` is NOT available** in service workers — TypeError at runtime
2. **`btoa()` crashes on strings >500MB** — RangeError: Invalid string length
3. **`chrome.runtime.sendMessage` has 64MiB limit** per message
4. **`Array.from(new Uint8Array(buffer))` is ~8x larger** than raw data (each byte → 64-bit float)
5. **`chrome.downloads` API is NOT available** in offscreen documents

**Working Solution (IndexedDB + Offscreen Document):**
1. Service worker downloads segments and stores each in IndexedDB immediately (key = segment index)
2. Service worker sends a tiny metadata message to offscreen document (just an array of valid indices)
3. Offscreen document reads segments from IndexedDB (shared origin), creates Blob + `URL.createObjectURL`
4. Offscreen document returns the blob URL to the service worker via `sendResponse`
5. Service worker calls `chrome.downloads.download({ url: blobUrl, saveAs: true })`

This bypasses ALL size limits — IndexedDB handles GBs, messages contain only metadata (~few KB).

### Video List Deduplication
Streaming sites generate multiple entries for the same video:
- `master.m3u8` (HLS master playlist)
- `index.m3u8` (HLS variant playlist — sub-playlist of master)
- Blob URL (the `<video>` element's source — falls back to HLS anyway)

The popup filters these into ONE entry with the user-friendly page title.
YouTube/Vimeo blob entries are hidden entirely (DRM, not downloadable).

### Embedded Players (YouTube, Vimeo)
- Cannot extract direct video URLs from cross-origin iframes
- Extension detects them for awareness but opens the embed URL in a new tab
- Direct downloading from YouTube would violate their ToS

### Ad Overlays on Streaming Sites
- Sites like ramoflix.net have multiple layers of ad overlays that intercept clicks
- Aggressive overlay removal needed — target fixed/absolute positioned divs with high z-index
- First click on play button often opens an ad popup; second click actually plays

## Security

- Never collect or transmit user browsing data
- All video detection runs locally in the browser
- No analytics, no tracking, no external API calls
- Minimal permissions in manifest.json
