# Vercel + Railway deployment

The frontend is a static React/Vite site on Vercel. The Express API runs on Railway. Auth, database, and object storage remain in Supabase, but the frontend calls them only through the Express API. The service-role secret never goes into a Vercel variable or browser bundle.

## 1. Configure Supabase

1. Create or select the Supabase project and run [`../backend/supabase/schema.sql`](../backend/supabase/schema.sql). For an existing project, also run [`../backend/supabase/tool-likes.sql`](../backend/supabase/tool-likes.sql) and [`../backend/supabase/admin-role-lockdown.sql`](../backend/supabase/admin-role-lockdown.sql).
2. In Auth settings, set the production Site URL to `https://toolify-pdf.vercel.app`. Add `https://toolify-pdf.vercel.app/auth/callback` and `http://localhost:5173/auth/callback` to the allowed redirect URLs for email confirmation and password recovery.
3. Configure email confirmation and SMTP in Supabase Auth before opening signups publicly.
4. Create and verify your administrator account. In the SQL editor, assign the first administrator:

   ```sql
   update public.profiles p
   set role = 'admin'
   from auth.users u
   where p.id = u.id and u.email = 'you@example.com';
   ```

The SQL creates the private `pdf-files` and `blog-media` buckets, profiles, jobs, blog tables, tool likes, and the admin-check function. Tool likes use a random browser ID and work without an account. Admin profile editing and account deletion are available in the control room; application routes do not provide role changes. Existing Supabase account and blog data remains in that project. New blog images are converted and resized to WebP on upload, and legacy JPEG/PNG blog images are served as cached WebP.

## 2. Deploy the API to Railway

1. Create a Railway service from this repository and set its root directory to `backend/`. Deploy the latest commit on `main` (the CORS allowlist fix is in `21f6aca` or later). Use Node 22.13 or newer and the start command `npm start` (the package start script runs `app.js`).
2. Set the following variables in the Railway service's Variables settings:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `CLIENT_ORIGIN` | `https://toolify-pdf.vercel.app` (add only exact, trusted preview/custom-domain origins, comma-separated; never use `*`) |
   | `PUBLIC_API_URL` | `https://pdftools-production-2045920f.up.railway.app` (public API origin used for blog and profile images) |
   | `SUPABASE_URL` | Your Supabase project URL |
   | `SUPABASE_ANON_KEY` | Your Supabase publishable/anon key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Your private Supabase service-role key |

   Do not add `/api` to `PUBLIC_API_URL`; the API adds its route prefix when creating media URLs. `CLIENT_ORIGIN` is a comma- or newline-separated allowlist of exact browser origins (scheme and hostname, with an optional port; no paths or wildcard). The canonical Toolify Vercel origin is allowed as a safe default, but explicitly configure it here and restart/redeploy the Railway service after changing variables.

   Set any optional AI variables there as well. Railway supplies `PORT`. Keep secrets in Railway's private variables and never put them in Vercel variables or browser code. The API validates the `Authorization` token with Supabase on each protected request and uses the service key only inside the backend.
3. Deploy or restart the service, then visit `https://pdftools-production-2045920f.up.railway.app/api/health`. It should report `status: ok` and `accountsConfigured: true`.
4. Verify CORS from PowerShell or a terminal. The preflight must return `204` and `Access-Control-Allow-Origin: https://toolify-pdf.vercel.app`:

   ```sh
   curl -i -X OPTIONS https://pdftools-production-2045920f.up.railway.app/api/tools/merge-pdf \
     -H "Origin: https://toolify-pdf.vercel.app" \
     -H "Access-Control-Request-Method: POST" \
     -H "Access-Control-Request-Headers: authorization,content-type"
   ```

   If the API returns `403` with `This application origin is not allowed.`, verify Railway is running the latest backend code, not just the frontend build. The canonical `https://toolify-pdf.vercel.app` origin is included by the backend even when `CLIENT_ORIGIN` contains other values, so this exact 403 means the running service is on an older/different backend revision or a different service/entry point. In Railway, check the deployed commit, repository branch (`main`), root directory (`backend/`), and start command (`npm start`), then redeploy the latest commit. Also set `CLIENT_ORIGIN=https://toolify-pdf.vercel.app` and restart. A successful health response without an `Origin` header does not prove CORS is configured; the response with the Vercel `Origin` must include `Access-Control-Allow-Origin`.

### Optional AI PDF assistant

The `/ai-pdf` page requires a signed-in account. It uses the existing PDF text extractor, then sends up to 40,000 characters of extracted text to OpenRouter only when a user requests a summary, explanation, quiz, or answer. Toolify does not save the uploaded PDF or extracted text. Signed-in users can copy answers or download a branded Toolify PDF. OpenRouter and its selected model provider receive the text; tell users not to submit confidential documents. The backend rate limits AI requests and exports to 12 requests per 15 minutes per IP.

To enable it, create an OpenRouter API key and set these backend environment variables:

| Variable | Value |
| --- | --- |
| `OPENROUTER_API_KEY` | Your private OpenRouter key; backend only |
| `OPENROUTER_MODEL` | `openrouter/free` (default free-model router) |
| `OPENROUTER_SITE_URL` | Your public frontend URL |
| `OPENROUTER_APP_NAME` | `Toolify` |

The free model router has provider availability and request limits that can change. OpenRouter currently documents 50 free-model requests per day and 20 per minute on its Free plan; failed calls can count toward the daily limit. This is suitable for a low-volume launch, not a guaranteed free or high-availability production service. Check [OpenRouter free models and rate limits](https://openrouter.ai/collections/free-models/) before launch. Keep the key only in `backend/.env` or the API host's private environment settings. Without the key, the feature stays visible but reports that AI is unavailable.

### Android PWA

The Vite frontend ships a web app manifest, 192px and 512px icons, a service worker, and an install button when the browser offers one. Deploy it over HTTPS, then open the frontend in Chrome on Android and choose **Install** (or Chrome's **Add to Home screen** menu). The app opens in standalone display mode. The service worker caches the app shell and built assets for a basic offline launch; API features such as PDF conversion, account data, and AI still require a network connection. A PWA install is not a Play Store APK/AAB submission.

## 3. Deploy the frontend to Vercel

Import the repository and set the Vercel **Root Directory** to `frontend/`. The project has its own `package.json` and lockfile there. Use `npm run build` as the build command and `dist` as the output directory. [`frontend/vercel.json`](../frontend/vercel.json) rewrites client-side routes to the React app while preserving generated static pages.

Set these Vercel environment variables for the deployments you use:

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | `https://pdftools-production-2045920f.up.railway.app/api` |
| `VITE_SITE_URL` | `https://toolify-pdf.vercel.app` |

Set the Vercel variables in **Production**, and in Preview only if you intend preview builds to call the production API. `VITE_API_URL` is public and contains no secret. Production builds require an HTTPS backend URL; the build will fail with a clear configuration error if this variable is missing or still set to the local `/api` value. The frontend accepts either the API origin or the API URL ending in `/api`; the documented setting includes `/api`. The API uses bearer tokens so frontend/API deployment on different domains does not require third-party cookies. The PDF renderer requires Node 22.13 or newer. Word conversions currently extract plain text and do not preserve page layout, images, or tables. PDF password protection and unlocking use the bundled QPDF WebAssembly engine.

The committed `frontend/.env.example` contains local development values only. `.env` files are ignored by Git and are not a substitute for host variables: Vite embeds `VITE_API_URL` and `VITE_SITE_URL` into the frontend at build time. Set them in Vercel and rebuild/redeploy after changing them. API routes are mounted under `/api`; requests to `/auth/login` or `/blog` at the API root are not valid routes. If the browser reports a network/CORS failure, check the deployed `/api/health`, verify the built `VITE_API_URL`, then check Railway's `CLIENT_ORIGIN` and run the OPTIONS preflight above. `beforeinstallprompt.preventDefault()` may also produce a Chrome console notice: that is expected because Toolify replaces the automatic install banner with its own Install button; it is unrelated to API requests.

The build pre-renders the public homepage, working tools, information pages, blog listing, and published blog articles. It also creates route-specific titles/descriptions/canonical URLs, JSON-LD for the app, `robots.txt`, and `sitemap.xml`. Configure `VITE_API_URL` during the Vercel build so it can retrieve published blog posts for pre-rendering and the sitemap.

## 4. Set account and storage retention

Saved outputs have a 24-hour deadline in the database. In Railway, configure a scheduled job using the `backend/` root directory, command `node src/scripts/cleanup-expired.js`, and schedule `*/15 * * * *`. Provide `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the job as private variables.

## 5. Local development

From the repository root:

1. Install each app's dependencies: run `npm install` in `backend/`, then in `frontend/`.
2. Copy `backend/.env.example` to `backend/.env` and set the Supabase credentials.
3. Keep `frontend/.env` on the local `/api` default to use the Vite development proxy. Set backend secrets only in `backend/.env`; never put them in the frontend.
4. Run `npm run dev` in `backend/` and `frontend/` in separate terminals.

The frontend proxies `/api` to `http://localhost:3000`, matching the backend's local `.env.example` port. Set the production API and site variables in Vercel rather than committing them to the repository.

## Operational notes

- API tools accept PDFs/JPEGs up to 50 MB each, 20 files, and 100 MB combined. PDF processing runs in bounded server memory; do not raise these limits without checking Railway container memory and process limits.
- Temporary tool uploads are held in process memory while the request runs and are not written to disk. Saved output files go to private Supabase Storage only after the user selects **Save to my files**.
- Auth tokens are kept in browser `sessionStorage` for the active tab and sent to the API as bearer tokens. Protect blog content and all other user-generated HTML with the existing API sanitizer.
- If the site uses Vercel preview URLs, list each permitted origin in `CLIENT_ORIGIN`; do not use `*` for CORS.
- Back up the Supabase database and Storage separately. The 24-hour job is for saved PDF outputs; it does not delete blog media.
