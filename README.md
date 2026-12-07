# Listr

Photos in, Vinted listing out: title, description (her ✨ style), item details and a price range.
iPhone home-screen web app + Mac and Windows apps, all from this repo.

- **iPhone:** https://stevenmelin.github.io/listr/ → Share → Add to Home Screen
- **Mac / Windows:** [Releases](https://github.com/stevenmelin/listr/releases) (built by GitHub Actions on every push to `main`)
- **Server:** Supabase project "Listr" (`supabase/schema.sql`, edge function `supabase/functions/generate`). The Claude API key lives only in the Supabase secret `ANTHROPIC_API_KEY`.

Start with the `START HERE` files and `SETUP SERVER - Steven.txt`.

Checks: `node tools/audit.mjs` (no install needed), `npm run typecheck`, `npm test`.
