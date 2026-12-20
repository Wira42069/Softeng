# FlowDraft

A guided writing workspace: pick a topic, draft in a focused editor, edit by structure, add citations and export to DOCX or PDF.

- **Free plan:** up to 5 drafts (chapters count), ad-supported, hosted AI locked. You can still use the assistant with your own model (see below).
- **Pro plan:** the hosted AI model (Groq), unlimited drafts, no ads.

These rules are enforced on the server (`backend/src/lib/plans.ts`, `backend/src/index.ts`), not only in the UI.

## Run locally

Secrets are never committed. Ask Wira for the real values.

1. **Backend env.** Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`, `DIRECT_URL` and `GROQ_API_KEY`.
   Use a separate development database, not the shared one, because migrations change the schema.
2. **Frontend env.** Copy `frontend/.env.example` to `frontend/.env`. Leave `VITE_API_BASE_URL` empty: Vite proxies `/api` to `localhost:3000`.
3. **Backend** (terminal 1):
   ```
   cd backend
   npm install
   npx prisma migrate dev     # applies all migrations to your dev database
   npm run dev
   ```
4. **Frontend** (terminal 2):
   ```
   cd frontend
   npm install
   npm run dev
   ```
5. Open http://localhost:5173, sign up, and start writing.

## Try the plans locally (no Stripe needed)

1. Set `ALLOW_DEV_UPGRADE=true` in `backend/.env` and restart the backend.
2. As a new user you are on Free: create 5 drafts and the 6th is blocked, and "AI Variations" shows a lock.
3. Click **Upgrade** (Dashboard or Projects page). With Stripe unconfigured, dev builds switch you to Pro directly.
4. To go back to Free, run in the browser console on the app: `fetch('/api/billing/dev-upgrade',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan:'free'})})`.

`dev-upgrade` is disabled whenever `NODE_ENV=production`.

## Real payments (Stripe)

1. In Stripe, create a product with a recurring monthly price. Put its id in `STRIPE_PRICE_ID` and your secret key in `STRIPE_SECRET_KEY`.
2. Add a webhook endpoint `https://<your-backend>/api/billing/webhook` for the events
   `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
   For local testing: `stripe listen --forward-to localhost:3000/api/billing/webhook`.
3. Set `VITE_PRO_PRICE` (frontend) to the price you charge, so the Pricing page matches.
4. Use Stripe test mode and test card `4242 4242 4242 4242` first.

## Admin and feedback

Users can send feedback from the Dashboard or Projects page. Set `ADMIN_EMAILS` in `backend/.env` to a comma-separated list of emails; those users see an **Admin** link and can read and delete feedback at `/admin`.

## Citations

Open **Sources** (book icon) in the editor to add sources by DOI (looked up on Crossref) or manually. Each source gets a stable **cite key** (for example `smith2024`).
Press **Cite** on a source to insert a real citation at the cursor: it shows as a chip such as "(Smith, 2024)", follows the chosen style (APA 7, MLA 9 or IEEE) and lets you add a page or section by clicking it.
The reference list in Preview, DOCX, PDF and the exports lists the sources you cited. Older drafts that only have plain-text citations still list every source, as before. The small icon next to **Cite** still inserts the old plain-text form.

## Multi-chapter projects

A project groups chapters (a thesis, a report, a book) under one title, with one shared list of sources and one citation style. Create one from **New multi-chapter project** on the Projects page.
The chapter rail in the editor sidebar reorders chapters by drag, and each chapter has a label, a word target and a stage (Topic, Outline, Drafting, Editing, Reflecting, Ready). Old standalone drafts are untouched and keep working as before.
Every chapter is a draft, so it counts toward the Free plan's 5 drafts.

## Exports

Besides DOCX, PDF, plain text and copy, the Export menu offers **Markdown** (citations as text, Pandoc `[@key]` or `[[key]]` links), **LaTeX** (`\cite{key}`), **BibTeX** (cited sources only) and, for a project, a **LaTeX project .zip** (chapters, `main.tex`, `references.bib`) or a **Markdown chapters .zip**. Exports are generated on the server from the saved draft, so they follow the draft as last saved.

## Writing assistant (five actions)

Open **Assistant** in the editor: *Variations*, *Tighten*, *Outline*, *Draft paragraph* and *Check claims*. Everything it writes is grounded in the sources you tick and keeps your citation keys; keys it makes up are dropped with a warning.
You choose what runs it (AI settings, in the Assistant header), on Free or Pro:

| Choice | What it is |
| --- | --- |
| Automatic | The hosted model on Pro; the copy-prompt route on Free |
| Copy prompt only | No model: copy the prompt into any assistant, paste the reply back |
| FlowDraft hosted model | Groq, Pro only |
| My Claude API key / My Gemini API key | Your own key |
| Claude CLI / Antigravity (agy) CLI | The `claude` or `agy` program on the machine that runs the server |

A personal key is kept in this browser's localStorage and sent with each request; the server uses it for that call only, never stores or logs it.
The two CLI options start a program on the server, so they work only when `NODE_ENV` is not `production` or when `ENABLE_LOCAL_CLI_AI=true` is set in `backend/.env`. Leave it off on a shared deployment.

## Tests

```
cd backend
npm test           # vitest: citations, exports, the assistant (mocked providers), routes (mocked database)
npm run typecheck  # type-checks src and tests
node ../scripts/sync-shared.mjs   # after editing backend/src/lib/shared/*
```

`backend/src/lib/shared/` holds the pure code (citations, conversion, structure) used by both apps. `scripts/sync-shared.mjs` copies it to `frontend/src/lib/shared/`; a test fails if the copy has drifted. Edit the backend copy, never the generated one.

## Deploying

Both apps deploy to Vercel (see each `vercel.json`). Before the first deploy of this version, apply the database migration to every real database:

```
cd backend
npx prisma migrate deploy
```

In production the backend requires `BETTER_AUTH_SECRET` and `FRONTEND_URL`.

## Project layout

- `backend/` Express 5, Prisma (Postgres), Better-Auth, Groq, Stripe
  - `src/lib/` plans, guards (login / Pro / admin), rate limits, Stripe client, `shared/` (code shared with the frontend), `llm/` (assistant providers), `exports.ts`, `zip.ts`
  - `src/routes/` billing, citations, feedback, admin, projects, ai and exports
  - `tests/` vitest suites
- `frontend/` React 19, Vite, TipTap
  - `src/pages/` Landing, Pricing, Login, ProjectsHome, NewDraft, Dashboard, Admin
  - `src/lib/` plan hook (`me.ts`), billing, citation formatting, assistant settings (`aiProvider.ts`), `shared/` (generated copy)
