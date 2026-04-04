---
applyTo: "src/background/**/*.ts"
---
# Background Service Worker Instructions

The background service worker is the central hub of the extension.

## Key Rules
- Service workers can be terminated at ANY time — never rely on in-memory state
- Use `chrome.storage.session` for tab-scoped video detection state
- Listen to `chrome.webRequest.onHeadersReceived` for video content-type detection
- Listen to `chrome.webRequest.onBeforeRequest` for URL pattern matching (.m3u8, .mpd, .mp4, etc.)
- Handle messages from content scripts and popup
- Trigger downloads via `chrome.downloads.download()`
- Update badge count when videos are detected: `chrome.action.setBadgeText()`

## State Management Pattern
```typescript
// Store detected videos per tab
interface TabVideoState {
  [tabId: number]: DetectedVideo[];
}

// Save to session storage
await chrome.storage.session.set({ [`tab_${tabId}`]: videos });

// Retrieve
const result = await chrome.storage.session.get(`tab_${tabId}`);
```

## Cleanup
- Listen to `chrome.tabs.onRemoved` to clean up state for closed tabs
- Listen to `chrome.tabs.onUpdated` with `changeInfo.status === 'loading'` to reset state on navigation
