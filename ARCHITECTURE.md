# FINDORA — System Architecture

> **Status**: Milestone 0 / Step 1 — Architecture & Project Scaffolding only. No application features or business logic are implemented yet.

---

## 1. Application Overview

**Findora** is an AI-powered Campus Lost & Found Detective platform built for a solo-developer hackathon under a strict `< 10 MB` GitHub repository budget. It helps students and campus staff report lost or found items, extract structured visual metadata from photographs, match lost and found reports with explainable reasoning, verify true ownership through private challenge questions, and coordinate safe item recovery.

---

## 2. Frontend / Backend Separation

Findora enforces a strict trust boundary between the browser client and the Firebase backend:

| Layer | Technology | Responsibilities | Trust Level |
| :--- | :--- | :--- | :--- |
| **Frontend (`src/`, `index.html`)** | Vanilla HTML5, CSS3, Modular ES6 JS | Accessible UI, form validation, HTML5 Canvas image compression (`< 2 MB`), API calls to backend endpoints, rendering explainable match results safely (`textContent` / safe DOM APIs). | **Untrusted** — never holds Gemini keys, hidden finder notes, verification answers, or finder contact info. |
| **Backend (`functions/src/`)** | Firebase Cloud Functions (Node.js ESM) | Input validation, image type/size re-verification, orchestration of the 4 AI/workflow modules, server-side Gemini API calls, Firestore read/write of privileged fields, state transition enforcement. | **Trusted** — holds `GEMINI_API_KEY` (via `.env` locally / Google Secret Manager in production) and private verification data. |
| **Data & Media** | Cloud Firestore & Firebase Storage | Structured item/match/verification/audit records and compressed JPEG/PNG/WebP item images protected by least-privilege security rules. | **Protected** — default-deny rules opened only to scoped, least-privilege policies in later milestones. |

---

## 3. Four-Agent & Service Responsibilities

### A. Vision & Intake Agent (`functions/src/agents/intakeAgent.js`)
- Analyses item photographs (via `geminiService.js`) and user-provided descriptions.
- Extracts normalized structured attributes:
  - `category`
  - `primaryColor`
  - `secondaryColor`
  - `brand`
  - `distinctiveMarkings`
- Validates and returns structured JSON matching a strict schema.
- Handles image analysis failures gracefully (returning explicit uncertainty/fallback metadata so intake still succeeds).

### B. Detective Matching Agent (`functions/src/agents/matchingAgent.js`)
- Compares lost reports against found reports (and vice versa).
- Combines weighted attribute comparison (category, colours, brand, markings, location/time context) with semantic similarity where appropriate.
- Ranks candidate matches and produces matching attributes plus human-readable explanations.
- Treats match scores strictly as **ranking indicators**, never as guaranteed probabilities.

### C. Ownership Verification Agent (`functions/src/agents/verificationAgent.js`)
- Generates 2–3 dynamic ownership challenge questions derived from private finder notes and distinctive item details.
- Stores expected answers exclusively on the trusted backend (never sent to the client).
- Evaluates claimant responses and enforces attempt limits to prevent brute-force guessing.
- Never discloses finder contact information or expected answers prior to successful verification.

### D. Recovery & Status Workflow (`functions/src/services/recoveryService.js`)
- Manages the item lifecycle states: `LOST`, `FOUND`, `MATCH_PENDING`, `VERIFIED`, `RECOVERED`.
- Enforces valid state transitions and rejects unauthorized or out-of-order status changes.
- Coordinates post-verification handoff / recovery completion.

### Supporting Backend Services
- **`functions/src/agentOrchestrator.js`**: Lightweight coordinator invoking the four modules in sequence or on-demand and recording an audit trail of agent actions.
- **`functions/src/services/geminiService.js`**: Single server-side wrapper for Google Gemini multimodal Flash API calls (`GEMINI_MODEL`), enforcing structured JSON output and handling API errors/timeouts.
- **`functions/src/services/firestoreService.js`**: Central data-access layer for Firestore reads, writes, transactions, and private/public projection separation.

---

## 4. Agent Communication and Orchestration Flow

```mermaid
flowchart LR
    Client["Browser Client (HTML5/CSS3/ES6)"]
    Orch["agentOrchestrator.js"]
    Intake["intakeAgent.js"]
    Match["matchingAgent.js"]
    Verify["verificationAgent.js"]
    Recov["recoveryService.js"]
    Gemini["geminiService.js (Gemini Flash)"]
    DB["firestoreService.js (Firestore)"]

    Client -->|"1. Submit report + compressed image"| Orch
    Orch -->|"2. Extract visual & text attributes"| Intake
    Intake <-->|"Structured JSON"| Gemini
    Orch -->|"3. Persist item (public + private)"| DB
    Orch -->|"4. Find & rank candidate matches"| Match
    Match -->|"Explainable ranked matches"| Client
    Client -->|"5. Request claim / answer challenges"| Orch
    Orch -->|"6. Generate / validate challenges"| Verify
    Verify <-->|"Private notes & answers"| DB
    Orch -->|"7. Transition state (VERIFIED / RECOVERED)"| Recov
    Recov --> DB
```

Every orchestration run records lightweight action metadata (agent name, timestamp, outcome/fallback status, target item ID) for observability and debugging.

---

## 5. Firestore Data Model Proposal

To enforce privacy and least-privilege access, public item listings and private verification secrets are separated:

- **`items/{itemId}`** (Public/Scoped item record)
  - `type`: `'LOST' | 'FOUND'`
  - `status`: `'LOST' | 'FOUND' | 'MATCH_PENDING' | 'VERIFIED' | 'RECOVERED'`
  - `title`, `description`, `campusLocation`, `reportedAt`
  - `attributes`: `{ category, primaryColor, secondaryColor, brand, distinctiveMarkings }`
  - `aiAnalysisStatus`: `'COMPLETED' | 'PARTIAL' | 'FAILED'`
  - `imagePath` (Storage reference, no raw public PII)
  - `reporterUid` (authenticated user reference)

- **`itemSecrets/{itemId}`** (Backend-only privileged sub-record; denied to all client reads)
  - `finderPrivateNotes`
  - `finderContact` (released only after `VERIFIED` state via trusted Cloud Function)
  - `distinctiveVerificationHints`

- **`matches/{matchId}`**
  - `lostItemId`, `foundItemId`
  - `rankingScore` (ranking indicator only)
  - `matchedAttributes`: `string[]`
  - `explanation`: `string`
  - `uncertaintyNote`: `string`
  - `status`: `'SUGGESTED' | 'DISMISSED' | 'CLAIM_IN_PROGRESS' | 'VERIFIED'`

- **`verifications/{verificationId}`**
  - `matchId`, `claimantUid`
  - `questions`: `Array<{ id, prompt }>` (client-safe prompts only)
  - `expectedAnswers` (server-only; never serialized to client responses)
  - `attemptsRemaining`, `status`: `'PENDING' | 'PASSED' | 'LOCKED' | 'FAILED'`

- **`agentLogs/{logId}`**
  - `orchestrationId`, `agentName`, `itemId`, `action`, `status`, `createdAt`

---

## 6. Item Status State Machine

```mermaid
stateDiagram-v2
    [*] --> LOST: Lost report created
    [*] --> FOUND: Found report created
    LOST --> MATCH_PENDING: Candidate match selected
    FOUND --> MATCH_PENDING: Candidate match selected
    MATCH_PENDING --> LOST: Claim failed / dismissed (lost item)
    MATCH_PENDING --> FOUND: Claim failed / dismissed (found item)
    MATCH_PENDING --> VERIFIED: Ownership challenge passed
    VERIFIED --> RECOVERED: Handoff confirmed
```

All transitions are validated exclusively inside `recoveryService.js`. Direct client writes to `status` are blocked by `firestore.rules`.

---

## 7. Image-Processing Pipeline

1. **Client Selection (`src/components/`)**: File input accepts only `.jpg`, `.jpeg`, `.png`, `.webp`.
2. **Client Compression (`src/services/imageCompression.js`)**:
   - Validates MIME type and magic/header constraints before processing.
   - Draws image onto an offscreen HTML5 `<canvas>`, downscaling oversized dimensions and iteratively adjusting quality so the output Blob is strictly `< 2 MB`.
3. **Upload & Storage Rules (`storage.rules`)**:
   - Enforces content type (`image/jpeg`, `image/png`, `image/webp`) and size limit (`< 2 MB`) at the storage boundary.
4. **Backend Re-validation (`functions/src/`)**:
   - Trusted Cloud Function re-verifies MIME type, byte length, and ownership before sending image bytes to `geminiService.js`.

---

## 8. Authentication and Authorisation Boundaries

- **Default-Deny Rules**: Both `firestore.rules` and `storage.rules` start in strict deny-all mode.
- **Planned Auth Model**: Firebase Authentication (campus/scoped user identity) verified via ID tokens on Cloud Function endpoints.
- **Privilege Separation**:
  - Claimants only see public item summaries, explainable match reasons, and challenge question prompts.
  - Finders' contact details and expected verification answers reside in backend-only collections (`itemSecrets`, `verifications.expectedAnswers`) and are never returned in client API payloads before `VERIFIED`.
  - Status changes require server-side authorization checks in `recoveryService.js`.

---

## 9. Gemini Integration Boundary

- **Server-Side Only**: All Gemini calls live exclusively in `functions/src/services/geminiService.js`. No Gemini SDK or API key ever enters `src/` or `index.html`.
- **Configuration**:
  - `GEMINI_API_KEY`: Loaded from `.env` locally (gitignored) and **Google Secret Manager** in deployed Cloud Functions.
  - `GEMINI_MODEL`: Configurable model identifier targeting a Gemini multimodal Flash model.
- **Structured JSON & Cost Control**:
  - Requests use explicit JSON schemas and concise prompts.
  - Visual extraction runs once per uploaded item and persists attributes to Firestore to avoid repeated Gemini calls during matching.

---

## 10. Testing Strategy

- **Runner**: Node.js built-in test runner (`node --test` using `node:test` and `node:assert/strict`).
- **Structure**:
  - `tests/unit/agents/`: Unit tests for `intakeAgent`, `matchingAgent`, `verificationAgent`.
  - `tests/unit/services/`: Unit tests for `recoveryService`, `geminiService`, `firestoreService`, and client utility logic (`imageCompression` pure helpers).
  - `tests/integration/`: End-to-end orchestration tests via `agentOrchestrator.js`.
- **Mocking & Coverage**:
  - Gemini and Firestore/Firebase dependencies are injected/mocked—zero live network calls in automated tests.
  - Tests cover happy paths, malformed AI responses, API failures, invalid state transitions, attempt-limit lockouts, file type/size rejections, and secret-leakage prevention.

---

## 11. Alignment with Judging Criteria

| Criterion | How Findora Satisfies It |
| :--- | :--- |
| **1. Code Quality** | Single-responsibility ES modules, JSDoc documentation, consistent error handling, zero framework bloat. |
| **2. Security** | Server-side Gemini secrets, default-deny Firestore/Storage rules, backend validation, private verification answers, safe DOM rendering. |
| **3. Efficiency** | Client-side HTML5 Canvas compression (`< 2 MB`), single-pass attribute extraction cached in Firestore, lightweight Vanilla JS frontend. |
| **4. Testing** | Native `node --test` unit and integration suite with mocked Google services covering edge cases and security boundaries. |
| **5. Accessibility** | WCAG 2.1 AA compliance: semantic HTML5 landmarks, keyboard operability, ARIA attributes, `>= 4.5:1` contrast, visible focus states. |
| **6. Alignment with Problem Statement** | End-to-end campus lost & found lifecycle: multimodal intake, explainable detective matching, challenge-based ownership verification, tracked recovery. |
| **7. Effective Use of Google Services** | Google Gemini multimodal Flash (structured JSON vision + reasoning), Firebase Cloud Functions, Cloud Firestore, Firebase Storage, Google Secret Manager. |

---

## 12. Repository-Size Management Strategy

- Strict `< 10 MB` limit enforced on **both tracked working-tree files and `.git` history**.
- `.gitignore` blocks `node_modules/`, `dist/`, `build/`, `.env*`, `.firebase/`, `coverage/`, local uploads, temporary images, OS files, and editor caches.
- No sample image datasets, video demos, or binary assets committed to Git.
- Periodic size verification of tracked files and `.git` storage before commits and releases.
