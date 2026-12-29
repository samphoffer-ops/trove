// Builds the website for Vercel (see mobile/vercel.json).
//
// 1. `expo export -p web` writes one static HTML file per route to dist/.
// 2. Dynamic routes come out as files like dist/product/[id].html. Vercel
//    rewrites in vercel.json point /product/<anything> at a bracket-free copy,
//    dist/product/_id.html, so deep links load with HTTP 200.
// 3. dist/404.html is the app's not-found page, so unknown URLs get a real 404.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Public client values (the anon key is safe to ship; row-level security
// protects data). Same values as the native app's production build.
process.env.EXPO_PUBLIC_SUPABASE_URL ||= 'https://xxyserlkigllpmtxzlsa.supabase.co';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||=
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk';

execSync('npx expo export -p web', { stdio: 'inherit' });

const dist = 'dist';
const copies = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== '_expo' && name !== 'assets') walk(p); continue; }
    const m = name.match(/^\[(\w+)\]\.html$/);
    if (m) { const to = join(dir, `_${m[1]}.html`); copyFileSync(p, to); copies.push(to); }
  }
})(dist);

copyFileSync(join(dist, '+not-found.html'), join(dist, '404.html'));
// Old GitHub Pages file, in case it comes back; Vercel doesn't use it.
if (existsSync(join(dist, 'CNAME'))) rmSync(join(dist, 'CNAME'));

console.log(`build-web: dynamic route shells ${copies.join(', ')}; 404.html written`);
