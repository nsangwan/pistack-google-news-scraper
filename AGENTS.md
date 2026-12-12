# AGENTS.md — PiStack Apify Actor Build Rules

- Runtime: Node 22 (`PATH="/usr/local/bin:$PATH"`). Base Docker image: `apify/actor-node:22`.
- Keep peak memory strictly under 256 MB (pure HTTP, NO Playwright/Puppeteer/Chromium).
- `.actor/actor.json` MUST use `"name": "google-news-scraper"` and `"title": "Google News RSS & Article Intelligence Scraper"` (≤ 63 chars).
- Billing: Use Apify Pay-Per-Event (`PAY_PER_EVENT`). Do NOT call `Actor.charge` for `actor-start` or `apify-actor-start` (Apify charges `apify-actor-start` automatically). ONLY call `Actor.charge({ eventName: 'article-extracted', count })` for emitted dataset items, strictly respecting `eventChargeLimitReached`.
- Validate all `.actor/*.json` schemas and run `npm test`, `npm run build`, `npm run smoke`, and a local `docker build` + container run check before finishing.
- Do NOT run `git push` or `apify push` — leave clean local changes for the coordinator.
