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

1. Create a Railway service from this repository and set its root directory to `backend/`. Use Node 22.13 or newer and the start command `npm start` (the package start script runs `app.js`).
2. Set the following variables in the Railway service's Variables settings:

   - `NODE_ENV=production`
   - `CLIENT_ORIGIN=https://toolify-pdf.vercel.app` (add only exact, trusted preview/custom-domain origins, comma-separated; never use `*`)
   - `PUBLIC_API_URL=https://pdftools-production-2045920f.up.railway.app` (public API origin used for blog and profile images)
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`

   Set any optional AI variables there as well. Railway supplies `PORT`. Keep secrets in Railway's private variables and never put them in Vercel variables or browser code. The API validates the `Authorization` token with Supabase on each protected request and uses the service key only inside the backend.
3. Deploy or restart the service, then visit `https://pdftools-production-2045920f.up.railway.app/api/health`. It should report `status: ok` and `accountsConfigured: true`.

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

Import the repository with the **repository root** as the project root. `vercel.json` sets the build command and `frontend/dist` output directory; Vercel supports project build/output overrides in this file ([Vercel build configuration](https://vercel.com/docs/builds/configure-a-build), [Vercel `vercel.json`](https://vercel.com/docs/project-configuration/vercel-json)).

Set these Vercel environment variables for the deployments you use:

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | `https://pdftools-production-2045920f.up.railway.app/api` |
| `VITE_SITE_URL` | `https://toolify-pdf.vercel.app` |

Set `CLIENT_ORIGIN` on Railway to the exact frontend origin (scheme and host, no path). The frontend accepts either the API origin or the API URL ending in `/api`; the documented setting includes `/api`. `VITE_API_URL` is public and contains no secret. The API uses bearer tokens so frontend/API deployment on different domains does not require third-party cookies. The PDF renderer requires Node 22.13 or newer. Word conversions currently extract plain text and do not preserve page layout, images, or tables. PDF password protection and unlocking use the bundled QPDF WebAssembly engine.

The committed frontend `.env.example` contains local development values only. `.env` files are ignored by Git, so for production set `VITE_API_URL` and `VITE_SITE_URL` in Vercel and rebuild/redeploy after changing them. If browser requests fail, confirm that `VITE_API_URL` points to the deployed API (preferably ending in `/api`), the API is running, and `CLIENT_ORIGIN` on Railway includes the exact deployed frontend origin. API routes are mounted under `/api`; requests to `/auth/login` or `/blog` at the API root are not valid routes.

The build pre-renders the public homepage, working tools, information pages, blog listing, and published blog articles. It also creates route-specific titles/descriptions/canonical URLs, JSON-LD for the app, `robots.txt`, and `sitemap.xml`. Configure `VITE_API_URL` during the Vercel build so it can retrieve published blog posts for pre-rendering and the sitemap.

## 4. Set account and storage retention

Saved outputs have a 24-hour deadline in the database. In Railway, configure a scheduled job using the `backend/` root directory, command `node src/scripts/cleanup-expired.js`, and schedule `*/15 * * * *`. Provide `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the job as private variables.

## 5. Local development

At the repository root:

1. `npm install`
2. Copy `backend/.env.example` to `backend/.env` and set the Supabase credentials.
3. The frontend uses the Vite `/api` proxy in development; Supabase credentials belong only in the backend environment.
4. Run `npm run dev`.

Run `npm run dev` in `backend/` and `npm run dev` in `frontend/` in separate terminals. The frontend proxies `/api` to `http://localhost:3000`, matching the backend's default local port. Set the production API and site variables in Vercel rather than committing them to the repository.

## Operational notes

- API tools accept PDFs/JPEGs up to 50 MB each, 20 files, and 100 MB combined. PDF processing runs in bounded server memory; do not raise these limits without checking Railway container memory and process limits.
- Temporary tool uploads are held in process memory while the request runs and are not written to disk. Saved output files go to private Supabase Storage only after the user selects **Save to my files**.
- Auth tokens are kept in browser `sessionStorage` for the active tab and sent to the API as bearer tokens. Protect blog content and all other user-generated HTML with the existing API sanitizer.
- If the site uses Vercel preview URLs, list each permitted origin in `CLIENT_ORIGIN`; do not use `*` for CORS.
- Back up the Supabase database and Storage separately. The 24-hour job is for saved PDF outputs; it does not delete blog media.
