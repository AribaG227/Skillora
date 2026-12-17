# Skillora – Skills Today, Success Tomorrow

Student career platform: **Discover** careers, **Craft** a resume, **Match** it to roles, **Learn** the missing skills, and now an **AI Career Assistant**, **AI resume feedback** and **AI learning roadmaps** powered by [Adaption](https://docs.adaptionlabs.ai/).

## Tech stack
- Frontend: plain HTML, CSS and JavaScript (PDF.js and Mammoth.js from cdnjs), `localStorage` for progress
- Backend: Node.js 18+, Express, dotenv
- AI: Adaption Responses API (`POST https://api.prod.adaptionlabs.ai/api/v1/responses`, `Authorization: Bearer <key>`), default model `qwen3.5-397b` (from Adaption's Models page)

## Project layout
```
Skillora/
├── frontend/   index.html, style.css, script.js (original site), ai.js (AI features)
├── backend/    server.js, routes/, controllers/, services/adaptionService.js, middleware/, utils/, tests/
├── scripts/    security-check.js
├── .gitignore  (contains .env)
└── README.md
```

## 1. Set up the backend
```bash
cd backend
npm install
cp .env.example .env        # Windows: copy .env.example .env
```
Open `backend/.env` and set your key:
```
ADAPTION_API_KEY=your_real_key_here
```
Then run:
```bash
npm start            # or: npm run dev
```
Check it: open http://localhost:3001/api/health. You should see `{"ok":true,"aiConfigured":true}`.

### Environment variables
| Variable | Required | Default | Purpose |
|---|---|---|---|
| `ADAPTION_API_KEY` | yes | – | Your Adaption key. Backend only. |
| `PORT` | no | 3001 | Server port |
| `ADAPTION_MODEL` | no | `qwen3.5-397b` | Model ID (see Adaption's Models page) |
| `ADAPTION_BASE_URL` | no | `https://api.prod.adaptionlabs.ai` | API base URL |
| `ADAPTION_TIMEOUT_MS` | no | 60000 | Timeout for one upstream attempt |
| `ADAPTION_TOTAL_TIMEOUT_MS` | no | 80000 (max 85000) | Total time including the retry; the browser waits 90s |
| `AI_DAILY_PER_IP` | no | 100 | AI requests per IP per UTC day |
| `AI_DAILY_TOTAL` | no | 500 | AI requests per UTC day for everyone |
| `AI_MAX_CONCURRENT` | no | 5 | AI requests running at once |
| `FRONTEND_ORIGIN` | no | localhost:5500, 127.0.0.1:5500, localhost:8080 | Comma-separated allowed browser origins (CORS) |
| `RATE_LIMIT_MAX` | no | 10 | AI requests per minute per IP |
| `TRUST_PROXY` | no | – | Set to `1` behind Render/Railway/Heroku so rate limiting sees real IPs |

## 2. Run the frontend
Serve the `frontend` folder with any static server, for example:
```bash
cd frontend
npx serve -l 5500        # or VS Code "Live Server" on port 5500, or: python3 -m http.server 8080
```
Open the printed address. `frontend/index.html` sets `window.SKILLORA_API` (default `http://localhost:3001`). That is a public URL, never a key.

## API endpoints
All are `POST`, JSON in and out. Success: `{ "ok": true, "data": {...} }`. Errors: `{ "error": { "code", "message" } }`.

| Endpoint | Body | Returns (`data`) |
|---|---|---|
| `POST /api/career/recommend` | `educationLevel`, `degree` (required), `year`, `interests[]`, `otherInterests`, `technicalSkills` (array or comma string), `softSkills[]`, `otherSkills`, `careerField`, `preferredRoles`, `shortTermGoals`, `longTermGoals` (at least one interest or skill) | `careers[3]`, `skillGap`, `roadmap` (beginner/intermediate/advanced), `actionPlan` |
| `POST /api/resume/analyze` | `resumeText` (80 to 20,000 characters used), optional `targetRole` | `overallFeedback`, `strengths`, `skills`, `weakSections`, `improvements`, `relevantRoles`, `skillsToDevelop`, `actionItems` |
| `POST /api/roadmap/generate` | `targetCareer`, `level` (beginner/intermediate/advanced), `hoursPerWeek` (1 to 60), `currentSkills` | `summary`, `stages[]` with `milestones` |
| `GET /api/health` | – | `{ ok, aiConfigured }` |

Status codes: 400 invalid input, 413 too large, 429 rate limited (or Adaption busy), 502 AI problem, 503 key not configured, 504 AI timeout.

## Security
- The key is read only from `process.env.ADAPTION_API_KEY` in `backend/services/adaptionService.js`.
- It is never in frontend code, responses, logs or browser storage. Error messages are sanitised and `utils/safe.js` redacts key-like strings.
- `.env` is in `.gitignore`. Only `.env.example` (placeholder) is committed.
- Resume text goes to the Skillora server and Adaption only after the user ticks a consent box. Our server does not write or log it, and sends `store: false`; Adaption's own data policy applies.
- Daily and concurrency caps are in memory, so they reset on restart. CORS is not authentication.
- Resume text is wrapped in data markers and the model is told to ignore instructions inside it.
- CORS allow-list, 200 KB body limit, input validation, rate limiting and request timeouts are built in.

Before deploying run `node scripts/security-check.js`. If a key was ever pasted into a chat, email or commit, revoke it in Adaption (Settings, API keys) and create a new one.

## Tests
```bash
cd backend
npm test                      # offline backend tests (Adaption is faked)
node tests/frontend.e2e.js    # frontend + real controllers, Adaption faked
node ../scripts/security-check.js

cd ../frontend                 # frontend tests (Node 18+, no browser needed)
for f in tests/*.test.js; do node --test "$f"; done
```
These tests do **not** call the real Adaption API. To test the real connection, start the backend with your key and run:
```bash
curl -X POST http://localhost:3001/api/roadmap/generate -H "Content-Type: application/json" \
  -d '{"targetCareer":"Data Analyst","level":"beginner","hoursPerWeek":6,"currentSkills":"Python"}'
```

## Deployment
**Backend (Render, Railway, Fly.io or similar)**: root directory `backend`, build `npm install`, start `npm start`. Add the environment variables above in the host's dashboard (never in the repo). Set `FRONTEND_ORIGIN` to your frontend URL and `TRUST_PROXY=1`.

**Frontend (Netlify, Vercel, GitHub Pages)**: publish the `frontend` folder. In `index.html`, change `window.SKILLORA_API` to your backend URL (for example `https://skillora-api.onrender.com`) and redeploy.

## Notes and limits
- Image-only PDFs (a picture of a resume) have no text and cannot be read. Paste the text instead.
- AI output is advice and may contain mistakes. It cannot guarantee jobs or ATS results.
- The in-memory rate limiter resets on restart and is per server instance.
- Job listings in MATCH are sample data, as labelled in the app.
- Resume "Print / Save as PDF" opens the browser's print window (choose "Save as PDF"); it does not generate a file by itself, and the layout can differ slightly between browsers.
- Form drafts (AI career form, roadmap form) are kept in this browser's storage so they survive page changes and reloads. Pasted resume text is kept in memory only and is lost on reload.
- If browser storage is full or blocked, a banner explains it. Unreadable saved data is copied to a `sk.backup.<time>` key before anything can overwrite it.
