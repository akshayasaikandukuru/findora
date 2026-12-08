# Findora — AI-Powered Campus Lost & Found Detective

Findora is a privacy-first campus Lost & Found web application built on the **Firebase Spark (no-cost) plan** with **Vanilla HTML5 / CSS3 / ES6 JavaScript**, **Node.js**, **Cloud Firestore**, **Firebase Authentication**, and **server-side Google Gemini AI**.

---

## Features

- **Authentication**: Email/Password registration, login, logout, and persistent sessions (`browserLocalPersistence`) via Firebase Authentication (with Google Sign-In ready in code once Authorized domains are configured).
- **Lost & Found Reporting**: Create Lost or Found reports, search by name/description, filter by type/status/category, view live Lost/Found/Recovered summary counters, mark reports `RECOVERED`, reopen reports, and delete own reports.
- **Privacy-First Firestore Separation**: Public listings (`publicReports`) never contain contact info, hidden identifying details, or verification clues (`privateReports` is owner-only).
- **Gemini AI Intake Intelligence (with Non-AI Fallback)**: Automatically suggests item categories, generates privacy-safe public descriptions, and extracts identifying attributes (`itemType`, `brand`, `primaryColor`, `secondaryColor`, `distinctiveFeatures`) on the backend, falling back gracefully to deterministic heuristics if Gemini is unavailable.
- **Explainable Matching Engine**: Compares active `LOST` and `FOUND` reports (excluding `RECOVERED` items), calculates transparent match percentages, displays human-readable match reasons, and clearly labels suggestions as unverified potential matches.
- **Device-Local Photos (Spark Plan)**: Validates JPEG/PNG/WebP signatures, compresses photos via HTML5 Canvas (`< 2 MB`), stores them in browser IndexedDB, and shows a clean placeholder on other devices.

---

## Technologies Used

- **Frontend**: Vanilla HTML5, CSS3, Modular ES6 JavaScript (zero frameworks)
- **Backend**: Zero-dependency Node.js HTTP & AI bridge (`scripts/localServer.js` + `api/` Vercel Serverless Functions + `functions/src/`)
- **AI**: Google Gemini Flash REST API (`GEMINI_MODEL`, server-side only)
- **Firebase (Spark Plan)**: Firebase Authentication, Cloud Firestore, `firestore.rules`
- **Testing**: Node.js native test runner (`node --test`)

---

## Setup Instructions

1. **Configure Environment Variables (`.env`)**:
   Copy `.env.example` to `.env` (never commit `.env`):
   ```bash
   copy .env.example .env
   ```
   Set `GEMINI_API_KEY` and `GEMINI_MODEL` (e.g., `gemini-3.5-flash-lite`) in `.env`.
   > **Important Security Note**: Gemini API access requires the server-side `GEMINI_API_KEY` environment variable in `.env`. Never place Gemini credentials in frontend code (`src/` or `index.html`).

2. **Firebase Setup (`findora-26`, Spark Plan)**:
   - Firebase Web App config is in `src/services/firebaseConfig.js`.
   - In Firebase Console for `findora-26`, ensure **Email/Password** authentication is enabled, the **(default) Cloud Firestore** database exists, and `firestore.rules` is published under **Firestore Database -> Rules**.

---

## Running Locally

Start the local server (serves the frontend and the server-side `/api/ai/analyze` endpoint):

```bash
npm start
```

Open **`http://127.0.0.1:5173`** in your browser.

Run the automated test suite:

```bash
npm test
```

---

## Documentation

- [System Architecture](ARCHITECTURE.md)
- [Workspace Rules](AGENTS.md)
