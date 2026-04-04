---
applyTo: "src/**/*.ts"
---
# TypeScript Instructions

- Use strict TypeScript. Never use `any` type.
- Always provide explicit return types for exported functions.
- Use `interface` for object shapes, `type` for unions/intersections.
- Prefer `readonly` properties where mutation isn't needed.
- Use `as const` for literal type assertions.
- Chrome extension APIs are typed via `@types/chrome` — always use the typed versions.
- When working with `chrome.runtime.sendMessage`, always type the message payload using the `ExtensionMessage` type from `src/types/index.ts`.
