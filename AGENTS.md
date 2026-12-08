# FINDORA — Permanent Workspace Rules

These seven constraints are always active across the entire Findora repository.

## RULE 1 — REPOSITORY SIZE
- Total repository must remain strictly below 10 MB.
- Exclude `node_modules/`, `dist/`, `build/`, `.env`, local uploads, and caches via `.gitignore`.
- Never commit large images, videos, datasets, or binary assets.
- Check both tracked files and `.git` object history, not merely the working directory.
- Never silently delete tracked data to satisfy the size limit.

## RULE 2 — CODE QUALITY
- Maintain single-responsibility modules with clear separation of concerns.
- Use clear naming conventions and JSDoc comments across modules, functions, and exports.
- Use ES modules (`import`/`export`) throughout frontend and backend code.
- Implement consistent, structured error handling.
- Avoid duplicated logic, unused dependencies, and dead code.
- Surface clear, user-friendly error messages without leaking internal stack traces or secrets.

## RULE 3 — SECURITY & PRIVACY
- Never expose Gemini credentials (`GEMINI_API_KEY`) in browser/client code.
- Use environment variables locally (`.env`, never committed) and Google Secret Manager for deployed backend secrets.
- Validate and sanitize all inputs on the trusted backend.
- Avoid unsafe DOM insertion such as `innerHTML` with untrusted content; prefer `textContent` and safe DOM construction.
- Restrict image uploads to JPEG, PNG, and WebP only.
- Compress uploaded images client-side to below 2 MB before upload.
- Re-enforce file type and size restrictions on the trusted backend and in `storage.rules`.
- Keep finder contact information and ownership verification answers private on the backend until verification succeeds.
- Apply least-privilege Cloud Firestore (`firestore.rules`) and Firebase Storage (`storage.rules`) permissions.

## RULE 4 — PERFORMANCE
- Compress photographs client-side using HTML5 Canvas prior to upload.
- Resize oversized images before upload to reduce bandwidth and storage footprint.
- Minimize Gemini API requests and avoid redundant calls.
- Prefer structured JSON responses from Gemini for deterministic parsing.
- Avoid unnecessary npm packages, large static assets, and repeated processing.

## RULE 5 — ACCESSIBILITY
- Follow WCAG 2.1 AA principles across all views and components.
- Use semantic HTML5 landmarks (`header`, `nav`, `main`, `section`, `footer`).
- Provide accessible labels (`<label>`, `aria-label`, `aria-describedby`) and keyboard-operable controls.
- Apply appropriate ARIA attributes on interactive components, status regions, and dialogs.
- Ensure minimum 4.5:1 colour contrast for normal text (and 3:1 for large text/UI components).
- Provide clearly visible keyboard focus indicators.

## RULE 6 — EXPLAINABLE AI
- Never show a numeric match score alone.
- Always display matching attributes and human-readable reasons for suggested matches.
- Clearly distinguish a suggested match (`MATCH_PENDING`) from verified ownership (`VERIFIED`).
- Clearly indicate uncertainty, partial matches, and failed AI operations with graceful fallbacks.

## RULE 7 — AUTOMATED TESTING
- Every agent and critical service must have corresponding automated tests.
- Use the Node.js native test runner (`node --test` / `node:test`).
- Mock Gemini and Firebase responses in unit and integration tests.
- Test successful operations, failure modes, invalid inputs, and security boundaries.
- Never claim tests passed without executing them after the latest edits and observing all cases pass.
