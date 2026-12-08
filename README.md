# ChemMax KPI Tracker

End-of-shift KPI check-in for ChemMax pharmacy staff, with store dashboards for managers and a head-office comparison view. Powered by Pharmacy Next.

- **Live address:** https://kpi.cmxmembers.com.au (staff) · https://kpi.cmxmembers.com.au/manage (managers and head office)
- **Hosting:** Cloudflare Workers, static assets only. No server code and no build step: Cloudflare serves the files in `web/` as they are.
- **Data:** Supabase (project `owtadoswvgzvnfbidhfm`, Sydney region). The browser talks to Supabase directly. Each pharmacy's data is walled off by row-level security in the database, so the public "publishable" key in `web/common.js` is safe to commit.

```
web/                      the whole app (served as-is)
  index.html, staff.js    staff phone app  (/)
  manage.html, manage.js  manager + head-office portal  (/manage)
  common.js               Supabase URL, publishable key, public reminder key, shared helpers
  styles.css              ChemMax theme
  sw.js                   offline shell + reminder notifications
  _headers                no-cache for the app shell
  icons/, vendor/         logos, app icons, supabase-js 2.117.2, qrcode-generator 2.0.4
supabase/                 reminder add-on SQL and the send-reminders Edge Function (reference)
wrangler.jsonc            Cloudflare config, custom domain kpi.cmxmembers.com.au
```

---

## For the developer: first deploy (about 15 minutes)

1. **Create a private GitHub repo** (for example `chemmax-kpi-tracker`) and commit these files as they are. `.gitignore` keeps the reminder secrets out. They're handed over separately and must never be committed.
2. **Connect it to Cloudflare:** Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → choose the repo.
   - Production branch: `main`
   - Build command: *(leave empty)*
   - Deploy command: `npx wrangler deploy`
   - Root directory: `/`
3. **Custom domain.** `wrangler.jsonc` already declares `kpi.cmxmembers.com.au` as a Workers custom domain. On deploy, Cloudflare creates the DNS record and certificate itself, **as long as the `cmxmembers.com.au` zone is on Cloudflare**, i.e. its nameservers point to Cloudflare even though the domain is registered with GoDaddy.
   - **Zone already on Cloudflare** (most likely, if the main site is deployed there): nothing more to do.
   - **DNS still at GoDaddy:** either move the nameservers to Cloudflare (Cloudflare → Add a domain → follow the steps; then GoDaddy → Domain → **Nameservers** → **Change** → enter Cloudflare's two), or remove the `routes` block from `wrangler.jsonc` and deploy as a **Cloudflare Pages** project instead (build output directory `web`, no build command), with a GoDaddy CNAME `kpi` → `<project>.pages.dev`.
   - Check for an existing `kpi` record in the zone before deploying. A Workers custom domain won't replace one.
4. Open https://kpi.cmxmembers.com.au. You should see the ChemMax logo and "Enter your store code".

**Updates:** edit files in `web/`, push to `main`, and Cloudflare redeploys in under a minute. `sw.js` and the pages are served `no-cache`, so phones pick up changes on their next open. When you change `sw.js`'s shell list, bump its `CACHE` name.

**Routing note:** Cloudflare serves `/manage` for `manage.html` and redirects `/manage.html` → `/manage` and `/index.html` → `/`. The app builds its links and QR codes as `/?store=CODE` and caches `./` and `./manage`, so this is expected.

## For head office: Supabase settings (2 minutes)

Supabase → **Authentication → URL Configuration**:

- **Site URL:** `https://kpi.cmxmembers.com.au/manage`
- **Redirect URLs → Add URL:** `https://kpi.cmxmembers.com.au/**`
- Keep `https://stellar-syrniki-2c4b11.netlify.app/**` until everyone has moved, then remove it.

## Switching everyone over

1. **Managers** sign in at https://kpi.cmxmembers.com.au/manage with their usual email and password.
2. In each pharmacy's **Store** tab, **reprint the QR code** or copy the new staff link. These are built from the address you're on, so open the portal at the new address first.
3. **Staff** scan the new QR code once, tap their name, enter their PIN, then add it to their home screen and delete the old icon. Phones treat the new address as a new app, so they sign in once more.
4. Staff using end-of-shift reminders tap **Turn on reminders** again.
5. Once everyone's on the new address, delete the Netlify site and remove its Supabase redirect URL.

## End-of-shift reminders

See `REMINDERS-SETUP.md`. The four Edge Function secrets and the schedule SQL (which contains the cron secret) are in the private bundle handed to head office, not in this repo.

## What's new in this version

- ChemMax branding: logo (light and dark), X-plus app icon, brand colours #CC2711 / #FABF01 / #0F69BA, Montserrat, and a "Powered by Pharmacy Next" footer.
- Date ranges on dashboards: Today, This week, This month, Last month as quick buttons. A "More periods" menu adds yesterday, last 7/30/90 days, last week, this/last quarter, this/last financial year (Jul–Jun), this/last calendar year, any of the last 36 months, and a custom from–to range.
- Clean-URL support for Cloudflare (links, QR codes, offline cache, notifications).
