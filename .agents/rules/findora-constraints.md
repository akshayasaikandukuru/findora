---
trigger: always_on
description: Permanent project constraints for Findora (repo size < 10 MB, security, accessibility, explainable AI, native node:test).
---

# Findora Workspace Constraints

Always enforce the seven permanent rules defined in the root [AGENTS.md](../../AGENTS.md):

1. **Repository Size (< 10 MB)**: Check tracked files and Git history; exclude `node_modules/`, build outputs, `.env`, local uploads, and caches; never commit large binaries/datasets or silently delete tracked data.
2. **Code Quality**: Single-responsibility ES modules, JSDoc comments, consistent error handling, no dead code or duplicated logic, user-friendly errors.
3. **Security & Privacy**: Keep `GEMINI_API_KEY` and all Gemini API calls server-side only (env locally, Secret Manager in prod); validate server inputs; never use `innerHTML` with untrusted content; restrict uploads to JPEG/PNG/WebP < 2 MB on both client and backend/Storage rules; keep finder contact details and verification answers private; enforce least-privilege Firestore/Storage rules.
4. **Performance**: Client-side HTML5 Canvas compression and resizing, minimal Gemini calls with structured JSON outputs, zero bloat dependencies.
5. **Accessibility**: WCAG 2.1 AA, semantic HTML5 landmarks, accessible labels, keyboard navigation, ARIA attributes, >= 4.5:1 contrast, visible focus indicators.
6. **Explainable AI**: Never display match scores alone; surface matched attributes and reasons; separate suggested matches from verified ownership; communicate uncertainty and AI failures clearly.
7. **Automated Testing**: Use `node:test` (`node --test`), mock Gemini and Firebase, cover happy paths, failures, invalid inputs, and security boundaries, and only report tests as passing after running them.
