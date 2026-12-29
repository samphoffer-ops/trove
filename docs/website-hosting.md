# Website hosting: shoptrove.app on Vercel

shoptrove.app is the Expo web build of `mobile/`. It has the marketing pages
(home, features, about, FAQ, contact, privacy policy, terms) and the signed-in
desktop app. It moved from GitHub Pages to Vercel on 2026-12-29 (#252).

- Build: `mobile/scripts/build-web.mjs`, configured in `mobile/vercel.json`.
- Words and images: `mobile/content/site.json` and `mobile/public/site/`. See
  `mobile/content/README.md`.
- Privacy policy and terms: `mobile/app/privacy-policy.tsx` and
  `mobile/app/terms.tsx`. The app and the site render the same files, so there is
  nothing to sync.

## What changes for visitors
- Same URLs: `/`, `/contact`, `/privacy-policy`, `/terms` (as linked from the App
  Store listing), plus `/features`, `/about`, `/faq`, `/sign-in`, and the app's routes.
- Deep links such as `/product/<id>` now return HTTP 200. On GitHub Pages they came
  back as HTTP 404 through the `404.html` fallback.
- `/for-brands` is hidden for 1.0: it's out of the nav and redirects to `/`, because
  it describes commission terms that aren't live (#252). The page file stays for v1.1.
- Each page has its own title, description and link-preview tags in the HTML.

## Steps for Sam

### 1. Add the project to your Vercel account (about 5 minutes)
Use the Vercel account you already have for your portfolio. Trove is a business,
and Vercel's free Hobby plan is for non-commercial use only, so this project
probably belongs on **Pro (about $20 a month)**. Decide this before you start.

1. In Vercel, click **Add New… → Project** and import the GitHub repo
   `samphoffer-ops/trove`. If the repo isn't in the list, click **Adjust GitHub App
   Permissions** and give Vercel access to it.
2. **Root Directory:** `mobile`. Leave Framework Preset as **Other**. Leave Build,
   Output and Install settings alone; `mobile/vercel.json` sets them.
3. You don't need any environment variables. The build script holds the public
   Supabase URL and anon key, the same values the GitHub Pages build used.
4. Click **Deploy**. When it finishes, open the `….vercel.app` link and check
   `/`, `/privacy-policy`, `/terms` and `/contact`.

Vercel then builds a preview for every pull request and publishes `main` to
production automatically.

### 2. Add the domain in Vercel
In the project, open **Settings → Domains** and add `shoptrove.app`. Let Vercel
also add `www.shoptrove.app`, set to redirect to `shoptrove.app`. Vercel then shows
the exact DNS values for this project: one **A** value for `shoptrove.app` and one
**CNAME** value for `www`. Use the values Vercel shows; they can differ by project.

### 3. Change DNS at Squarespace
Squarespace → Domains → shoptrove.app → **DNS** → Custom records.

| Action | Host | Type | Value |
|---|---|---|---|
| Delete | `@` | A | `185.199.108.153` |
| Delete | `@` | A | `185.199.109.153` |
| Delete | `@` | A | `185.199.110.153` |
| Delete | `@` | A | `185.199.111.153` |
| Add | `@` | A | the A value from Vercel's Domains screen |
| Add | `www` | CNAME | the CNAME value from Vercel's Domains screen |

**Don't touch these.** They run Google Workspace email:

| Host | Type | Value |
|---|---|---|
| `@` | MX | `10 smtp.google.com` |
| `@` | TXT | `v=spf1 include:_spf.google.com -all` |
| `@` | TXT | `google-site-verification=iOwlTyiIJBy7QgD81rnG5ceJlsG-SOC5P4BOPrjThks` |

Leave the nameservers alone. DNS stays at Squarespace.

`.app` domains only load over HTTPS. Vercel issues the certificate a few minutes
after the A record points at it. Until then a visitor can briefly get a certificate
warning, so make the change at a quiet time, not on the day of App Review.

### 4. After the change
Tell Claude when it's done. Claude then checks:
- `dig shoptrove.app A` shows Vercel's address. MX and both TXT records are unchanged.
- `https://shoptrove.app/`, `/contact`, `/privacy-policy` and `/terms` return 200
  from Vercel, with the policy text in the HTML.
- `https://www.shoptrove.app` redirects to `https://shoptrove.app`.
- Sending a test email to a shoptrove.app address still arrives.

Cutover done 2026-12-29: DNS checked on Google, Cloudflare and Squarespace
resolvers, MX/SPF/verification unchanged, all URLs 200 from Vercel with a Let's
Encrypt certificate. GitHub Pages was then retired: `.github/workflows/deploy.yml`
and `mobile/public/CNAME` deleted. Remaining for Sam: in GitHub → repo Settings → Pages, remove the custom
domain and set Source to **None**.

## Rolling back
Put the four `185.199.108–111.153` A records back and delete the Vercel A and `www`
records, and redeploy GitHub Pages from the last commit that had
`.github/workflows/deploy.yml`. Vercel's dashboard can also roll back to any earlier deployment.
