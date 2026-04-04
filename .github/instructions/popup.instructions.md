---
applyTo: "src/popup/**/*.ts"
---
# Popup UI Instructions

The popup is the user-facing UI of the extension.

## Key Rules
- Query the background service worker for detected videos on the active tab
- Display video list with: thumbnail (if available), title/filename, resolution, file size estimate, format
- Provide a download button per video, and a "Download All" button
- Show loading state while querying
- Show empty state with helpful message when no videos detected
- Use vanilla DOM manipulation — no React/Vue/frameworks
- Keep the popup width at 380px, scrollable for long lists
- Use the extension's CSS variables for consistent theming
