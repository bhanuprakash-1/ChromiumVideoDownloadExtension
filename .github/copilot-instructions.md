# Copilot Instructions for Video Downloader Extension

## Project Context

This is a Chrome/Edge browser extension (Manifest V3) written in TypeScript that detects and downloads videos from websites. The extension uses a three-layer architecture: background service worker for network interception, content scripts for DOM scanning, and injected scripts for page-context interception.

## Coding Standards

- **Language**: TypeScript with strict mode enabled
- **Style**: Use `const` by default; `let` only when reassignment is needed; never `var`
- **Types**: Always use explicit return types on exported functions. Never use `any` — use `unknown` and narrow with type guards
- **Async**: Always use `async/await` over `.then()` chains
- **Error handling**: Wrap all `chrome.*` API calls in try/catch blocks
- **Naming**: camelCase for functions/variables, PascalCase for types/interfaces, UPPER_SNAKE_CASE for constants, kebab-case for file names
- **Imports**: Use named imports, not default imports. Group: external deps → chrome types → local modules
- **Comments**: Only comment non-obvious logic. Don't comment self-documenting code

## Architecture Rules

- All inter-component communication MUST use the `MessageType` enum from `src/types/index.ts`
- Content scripts MUST NOT access page-context JS directly — use the injected script pattern
- Background service worker MUST NOT store state in global variables — use `chrome.storage.session`
- Downloads MUST be triggered via `chrome.downloads.download()` in the background service worker
- Video metadata MUST conform to the `DetectedVideo` interface in `src/types/index.ts`

## Build System

- Webpack 5 with ts-loader for TypeScript compilation
- `npm run build:dev` for development, `npm run build` for production
- Output goes to `dist/` folder which is the unpacked extension directory
- `manifest.json` is copied from `src/manifest.json` — edit the source, not dist

## Testing

- E2E tests use Playwright via MCP server
- Test files go in `tests/e2e/` with `.spec.ts` extension
- Test against real websites with known video content
- Always verify both detection AND download functionality

## When Adding Features

1. Update types in `src/types/index.ts` first
2. Implement detection logic
3. Update popup UI if new user-facing functionality
4. Update AGENTS.md and README.md if architecture changes
5. Run `npm run build:dev` and test in browser

## Security

- Never add permissions beyond what's needed
- Never collect, store, or transmit user browsing data
- All processing happens locally in the browser
- No external API calls from the extension
