---
name: e2e-testing
description: End-to-end testing patterns for Chrome extensions using Playwright via MCP.
---
# E2E Testing Skill

## Setup

This project uses Playwright via MCP server for E2E testing. The MCP server is configured in `.vscode/mcp.json`.

## Testing Chrome Extensions with Playwright

### Loading Extension
```typescript
const { chromium } = require('playwright');

const browser = await chromium.launchPersistentContext('/tmp/test-profile', {
  headless: false,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
  ],
});
```

### Getting Extension ID
```typescript
// Wait for service worker
const serviceWorker = await browser.waitForEvent('serviceworker');
const extensionId = serviceWorker.url().split('/')[2];
```

### Testing Popup
```typescript
const popupPage = await browser.newPage();
await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
await popupPage.waitForSelector('.video-list');
```

### Testing Content Script
```typescript
const page = await browser.newPage();
await page.goto('https://example.com/page-with-video');
// Wait for content script to detect videos
await page.waitForTimeout(2000);
// Check badge count via popup
```

## Test Scenarios

### Must-have tests
1. Extension loads without errors
2. Popup opens and shows correct UI states (empty, loading, videos found)
3. HTML5 `<video>` detection on a page with direct video source
4. HLS stream detection on a page serving .m3u8
5. Download button triggers chrome.downloads API
6. Badge count updates when videos are found
7. State resets on page navigation

### Test fixtures
Place test HTML files with embedded videos in `tests/fixtures/`.
Serve them locally during tests if needed.

## MCP Testing Pattern
When using Playwright MCP server:
1. Navigate to a page with known video content
2. Wait for extension to detect videos
3. Use `browser_evaluate` to inspect extension state (NOT direct popup navigation)
4. Verify detected videos via evaluate or console messages
5. Click download and verify download starts

## Critical: Playwright MCP Extension Mode Pitfalls

**NEVER navigate to `chrome-extension://` URLs** — this will permanently break the
Playwright session and require a full MCP restart. The Playwright MCP extension connects
to an existing browser and cannot access other extensions' internal pages.

**Workarounds for checking extension state:**
- Use `browser_console_messages` to check for extension log output
- Use `browser_evaluate` to read DOM changes made by content scripts
- Use `browser_network_requests` to verify video stream URLs were loaded
- Navigate to the embed URL directly in the main frame (not as extension page)

**Known issues with overlay-heavy sites (e.g., ramoflix.net):**
- Ad overlays block clicks — remove them first with `browser_evaluate`:
  ```js
  document.querySelectorAll('.wkmh, [class*="overlay"], [class*="popup"]').forEach(el => el.remove());
  ```
- Click the video server option only after overlay removal
- Wait 5+ seconds after server click for iframe to load

## Test Verification Site
- Primary: `https://ramoflix.net/margin-call/`
- This site uses iframe-embedded players from third-party domains (e.g., soap2night.cc)
- The video player loads inside cross-origin iframe → extension must detect via `webRequest` API in background service worker
- Server options: Vidsrc, Vidwtf, Videasy, 111movies
