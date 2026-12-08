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

The SQL creates the private `pdf-files` and `blog-media` buckets, profiles, jobs, file-share records, blog tables, tool likes, and the admin-check function. For an existing project, rerun schema.sql after deploying these changes to add usernames, share records, and blog view counts. Apply `google-drive.sql` separately as described in section 5 before deploying Drive-enabled backend code. Tool likes use a random browser ID and work without an account. Admin profile editing and account deletion are available in the control room; application routes do not provide role changes. Existing Supabase account and blog data remains in that project. New blog images are converted and resized to WebP on upload, and legacy JPEG/PNG blog images are served as cached WebP.

## 2. Deploy the API to Railway

1. Create a Railway service from this repository and set its root directory to `backend/`. Deploy the latest commit on `main` (the CORS allowlist fix is in `21f6aca` or later). Use Node 22.13 or newer and the start command `npm start` (the package start script runs `app.js`).
2. Set the following variables in the Railway service's Variables settings:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `CLIENT_ORIGIN` | `https://toolify-pdf.vercel.app` (add only exact, trusted preview/custom-domain origins, comma-separated; never use `*`) |
   | `PUBLIC_API_URL` | `https://pdftools-production-2045920f.up.railway.app` (public API origin used for media, file shares, and profile previews) |
   | `PUBLIC_SITE_URL` | `https://toolify-pdf.vercel.app` (public frontend origin used for social previews) |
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

## 4. Set storage quota cleanup

Saved files remain until their owner deletes them, with a 100 MiB quota per account. In Railway, configure a scheduled job using the `backend/` root directory, command `node src/scripts/cleanup-reservations.js`, and schedule `*/15 * * * *`. It removes only abandoned upload reservations older than six hours. Provide `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as private variables.

## 5. Google Drive storage

Follow these steps in order. The Google account used for Google Cloud can differ from the email account you use to sign in to Toolify.

### Step 1: Install the database tables

1. Open your Supabase project and choose **SQL Editor**.
2. In this repository, open `backend/supabase/google-drive.sql`, copy the entire file, paste it into a new Supabase query, and choose **Run**.
3. Wait for a success message. This migration adds the tables and columns used by Drive and the `/api/jobs` page. If jobs still show a 500 error, open **Railway → your API service → Deployments → latest deployment → View Logs** and look for the first database error.

Existing saved files remain in Supabase Storage as local files. PostgreSQL stores file metadata only.

### Step 2: Register the callback with Google

1. Open Google Cloud Console and select the project that owns your OAuth client.
2. Make sure **Google Drive API** is enabled.
3. Open **APIs & Services → Credentials** and click the OAuth client used by Toolify. It must be a **Web application** client.
4. Under **Authorized redirect URIs**, add this exact line, with no spaces or extra slash at the end:

   `https://pdftools-production-2045920f.up.railway.app/api/drive/callback`

5. Click **Save**. This entry must be under **Authorized redirect URIs**, not **Authorized JavaScript origins**.

If Google still shows `redirect_uri_mismatch`, look at the `redirect_uri=` value on that error page. Copy that complete value into **Authorized redirect URIs** and save. It must belong to the same Google OAuth client whose client ID is configured on Railway.

### Step 3: Set the Railway variables

Open **Railway → your API service → Variables**. Add or update these variables. Do not put the client secret or encryption key in Vercel or frontend files.

| Variable | Value |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Client ID shown on the Google OAuth Web application page |
| `GOOGLE_CLIENT_SECRET` | Client secret shown for that same Google OAuth client |
| `GOOGLE_REDIRECT_URI` | `https://pdftools-production-2045920f.up.railway.app/api/drive/callback` |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Generate as described below; paste only the printed value |

To generate the encryption key on Windows, open PowerShell, run this **whole command**, then copy its output:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

The output is a string ending in `=`. Paste the output alone into Railway's `GOOGLE_TOKEN_ENCRYPTION_KEY` value field. Do not paste `node -e`, `console.log`, quotation marks, or the example text `BASE64_32_BYTE_KEY`. Generate it once and keep it unchanged: changing it later prevents Toolify from reading Drive tokens already saved in the database.

After adding the variables, Railway should redeploy the API. If it does not, open the service and click **Deploy** to redeploy the latest code. The local `backend/.env` uses the localhost callback for local development; it is separate from Railway's production variables. Replace its example encryption-key placeholder only if you run the backend locally. Use a stable key for any environment connected to Drive tokens in the database.

### Step 4: Try the connection again

1. Open the live Toolify site and sign in with your existing email account.
2. Go to **Profile → Google Drive storage → Connect Google Drive**.
3. Choose a Google account and approve the request.

The app requests `drive.file` plus Google account identity and creates a `Toolify Files` folder. If Google's consent screen is in testing mode, add the Google account you are testing with as a test user in the consent-screen settings.

### Related errors

- `redirect_uri_mismatch`: Google Cloud's **Authorized redirect URIs** entry and Railway's `GOOGLE_REDIRECT_URI` do not exactly match the `redirect_uri=` shown on Google's error page.
- `GOOGLE_TOKEN_ENCRYPTION_KEY must be ... 32 random bytes`: Railway still has the placeholder or the command was pasted instead of its output. Generate a key using the command above and paste only its output.
- `/api/jobs` returns 500: the Supabase migration in Step 1 is missing or failed; check the first database error in Railway logs.
- Socket.IO WebSocket console error: deploy the current frontend; it starts realtime with polling and upgrades to WebSocket when the host supports it.

The Files page reports Toolify local storage separately from Drive and shows the connection status; Profile settings displays Drive quota returned by the Google API when available. Selecting **Auto** stores files locally until the 100 MiB local quota would be exceeded, then uses a connected Drive. Selecting Google Drive stores new files in the app's folder. A Drive disconnect is blocked while Toolify-managed Drive files remain, so delete those files from Toolify first.

## 6. Local development


From the repository root:

1. Install each app's dependencies: run `npm install` in `backend/`, then in `frontend/`.
2. Copy `backend/.env.example` to `backend/.env` and set the Supabase credentials.
3. Keep `frontend/.env` on the local `/api` default to use the Vite development proxy. Set backend secrets only in `backend/.env`; never put them in the frontend.
4. Run `npm run dev` in `backend/` and `frontend/` in separate terminals.

The frontend proxies `/api` to `http://localhost:3000`, matching the backend's local `.env.example` port. Set the production API and site variables in Vercel rather than committing them to the repository.

## Operational notes

- API tools accept PDFs/JPEGs up to 50 MB each, 20 files, and 100 MB combined. PDF processing runs in bounded server memory; do not raise these limits without checking Railway container memory and process limits.
- Temporary tool uploads are held in process memory while the request runs and are not written to disk. Saved outputs go to private Supabase Storage or, when selected or the local quota is full, the user's Google Drive. PostgreSQL stores metadata only.
- Auth tokens are kept in browser `localStorage` so users stay signed in across browser restarts, and sent to the API as bearer tokens. Protect blog content and all other user-generated HTML with the existing API sanitizer.
- If the site uses Vercel preview URLs, list each permitted origin in `CLIENT_ORIGIN`; do not use `*` for CORS.
- Back up the Supabase database and Storage separately. The reservation cleanup job never deletes saved files or blog media.
### Realtime and social features

Apply `backend/supabase/social.sql` in the Supabase SQL Editor after the main `schema.sql` migration. Then apply `backend/supabase/upgrade-performance.sql` to add share click analytics and remove the retired chat tables and message notifications. The latter permanently deletes chat history, matching the product removal. Notifications still use the authenticated Socket.IO connection on the existing Railway backend origin.

For email-code password recovery, configure the Supabase Auth recovery email template to include the one-time token (`{{ .Token }}`) and retain SMTP delivery. Keep the `{{ .ConfirmationURL }}` link in the same template so older recovery links continue to work.

Shares created before the backend fix may still point at a storage object that has already been deleted. The database cannot recreate missing file bytes; the owner must save the output again and create a fresh share link in that case.
