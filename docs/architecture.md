# Architecture

```text
React/Vite frontend (Vercel)
  └── Axios + bearer session ── HTTPS ──> Express API (Railway)
                                            ├── Supabase Auth
                                            ├── Supabase Postgres (service role)
                                            ├── Supabase Storage (service role)
                                            └── pdf-lib processing (server memory)
```

## Frontend

`frontend/` contains the React app, route UI, Axios API client, and Vite build. The frontend has no Supabase client or Supabase credentials. It stores the short-lived access/refresh token pair in `localStorage` to keep users signed in across browser restarts, sends access tokens as bearer headers, and refreshes them through the API. Axios handles multipart PDF uploads, API errors, downloads, and progress for the upload portion.

Public pages are pre-rendered at build time. `frontend/scripts/generate-seo.js` includes canonical/title/description metadata, software JSON-LD, route HTML, a sitemap, and robots rules. If `VITE_API_URL` is set during build, it also fetches published blog entries and pre-renders their pages.

## API

`backend/app.js` is the Passenger entry point. `backend/src/server.js` sets security headers, exact-origin CORS, rate limits, and API routing. Routes are split by auth, tools, jobs, profiles, blog, and administration. Only the Express API can use the Supabase service key.

Protected API requests validate their bearer token with Supabase Auth. Admin requests also read the role from `profiles`; they do not trust a role sent by the browser. The service role bypasses RLS, so route middleware and user ownership filters are mandatory. The application exposes admin account profile editing and account deletion, but no account-role change action.

The four implemented PDF tools run on the Express server. Upload limits are 50 MB per file, 20 files, and 100 MB total. Two processing slots and a small bounded queue limit simultaneous memory use. Upload buffers are not written to disk. The output is returned to the browser; a second authenticated API call stores it only after the user chooses Save to my files.

## Data and storage

Supabase remains the identity, database, and object-storage provider; Vercel and serv00 do not share a local database. The API mediates every browser operation. Saved PDFs use the private `pdf-files` bucket. Blog/profile images use `blog-media`. The `jobs` table records owner and saved-file metadata. Saved files stay in private storage until the owner deletes them, subject to a 100 MiB per-account quota. A cleanup job removes only abandoned upload reservations.

Public blog reads and blog/profile image uploads and delivery are served by the API. Blog likes require an authenticated user; tool-card likes are stored per browser visitor. New comments are held for moderation, and all administrator actions require an account whose database role is `admin`. Blog images are resized and converted to WebP. The API sanitizes rich post HTML both when saving and when returning a post.

## Deployment boundary

Vercel's project root is `frontend/`; Railway's service root is `backend/`. `VITE_API_URL` and `VITE_SITE_URL` are public build-time variables. `SUPABASE_SERVICE_ROLE_KEY` remains in Railway's private environment only. See [`deployment.md`](deployment.md) for setup and limits.
