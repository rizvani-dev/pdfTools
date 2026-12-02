# Implementation status

## Completed in this project

- Split the npm workspace into a Vite/React frontend and independently installable Express backend.
- Moved PDF processing behind Express for merge, split, rotate, and JPG-to-PDF.
- Added server-mediated Supabase Auth, profile/photo operations, private saved-file storage, downloads, and deletion.
- Moved public blog reads, likes, comment submissions, blog media uploads, post editing, account profile editing/deletion, and moderation behind Express. Admins cannot change account roles through application routes.
- Added server-side validation, API authentication/authorization, rate limits, security headers, exact-origin CORS, a bounded PDF queue, and blog HTML sanitization.
- Added Vercel config, serv00 Passenger `app.js`, deployment documentation, and a scheduled cleanup script for expired saved outputs.
- Added public route pre-rendering, dynamic blog metadata, canonical URLs, SoftwareApplication JSON-LD, robots rules, and a generated sitemap.

## Still required from the deployer

- Configure Supabase Auth, Storage, SMTP, and OAuth settings; apply `supabase/schema.sql`; create the first admin.
- Set production `VITE_API_URL` / `VITE_SITE_URL` in Vercel and `SUPABASE_URL`, anon key, service-role key, and exact `CLIENT_ORIGIN` on serv00.
- Deploy the API to a serv00 Node.js site, deploy the frontend to Vercel, and schedule the cleanup cron job.
- Replace example domains and allowed origins with the real deployment domains.

## Product scope and capacity notes

- Four tools are implemented. The directory's other entries remain unavailable and are not presented as working tools.
- Email confirmation and password recovery depend on external Supabase configuration. Production email deliverability requires a configured SMTP provider.
- Uploaded PDFs are processed in Node memory. Limits and a bounded queue are set for small hosted Node environments; measure actual serv00 memory and CPU before increasing concurrency or upload sizes.
- Account and blog data remain in Supabase. The Express API is the only browser-facing path to those services, but Supabase itself must be backed up and maintained.
- Public pages are generated at build time. Published blog pages appear in the sitemap/prerender only when the backend is reachable using `VITE_API_URL` during the Vercel build.
