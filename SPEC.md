# PiStack Google News RSS & Article Intelligence Scraper (`google-news-scraper`)

## 1. Goal & Value Proposition
Build a blazing-fast, zero-proxy, zero-CAPTCHA Apify Pay-Per-Event (PPE) Actor in TypeScript (Node 22, 256 MB RAM) that extracts real-time **Google News articles** by keyword query, topic, or geo headline feed — with deduplication, date-window filtering, optional publisher URL resolution, and optional clean article text/Markdown extraction for AI agents and brand monitoring.

- **Slug (`actor.json` `name`):** `google-news-scraper`
- **Title (`actor.json` `title`, ≤ 63 chars):** `Google News RSS & Article Intelligence Scraper` (46 chars)
- **Pricing (PPE):**
  - Default start event (automatic by Apify platform — do NOT call `Actor.charge` for start): `apify-actor-start` (`$0.001`)
  - Primary custom event (charged by Actor code): `article-extracted` (`$0.0005` = `$0.50 / 1,000` articles; Store discounts down to `$0.35/1k`)

## 2. Data Sources & Features (100% Public Zero-CAPTCHA HTTP)
1. **Google News Official RSS Endpoints:**
   - Keyword search: `https://news.google.com/rss/search?q=<query>&hl=<hl>&gl=<gl>&ceid=<gl>:<lang>`
   - Supports Google News operators (`when:7d`, `site:techcrunch.com`, exact quotes) AND structured `timeRange` helper (`1h`, `24h`, `7d`, `30d`, `all`) appended cleanly when not already present in query.
   - Top stories / Topics: `https://news.google.com/rss?hl=...&gl=...&ceid=...` and topic feeds (`WORLD`, `BUSINESS`, `TECHNOLOGY`, `SCIENCE`, `HEALTH`, `SPORTS`, `ENTERTAINMENT`, `NATION`).
   - Geo headlines: `https://news.google.com/rss/headlines/section/geo/<location>?hl=...&gl=...&ceid=...`.
2. **XML/RSS Parsing & Normalization:**
   - Parse `<item>` cleanly (`fast-xml-parser` or `cheerio` XML mode): `title` (strip trailing ` - Source Name` cleanly into `cleanTitle`), `link` (Google News URL), `guid`, `pubDate` (normalized ISO-8601 `publishedAt`), `source` (`sourceName`, `sourceUrl`), `description` (clean HTML-stripped snippet).
3. **Optional Publisher URL Resolution & Article Extraction (`extractArticleContent: boolean`, default `false`):**
   - When `resolvePublisherUrl: true` or `extractArticleContent: true`, attempt to decode Google News protobuf article URLs (`CBMi...` base64 decoding for legacy URLs or HTTP redirect / `batchexecute` decode where public) with graceful fallback to the Google News link if non-decodable or blocked (never fail the run on a single publisher 403/timeout!).
   - When `extractArticleContent: true` and publisher HTML returns HTTP 200, extract clean `articleText` + `articleMarkdown` + `ogImage` + `wordCount` using `cheerio` / `@mozilla/readability` + `linkedom` + `turndown` (strict per-request timeout 8s, concurrency-capped).

## 3. Input Schema (`.actor/input_schema.json`)
- `queries`: string array (e.g. `["OpenAI", "Atlassian Forge"]`), default `["artificial intelligence"]`
- `topics`: array of enum `["TOP_STORIES", "WORLD", "BUSINESS", "TECHNOLOGY", "SCIENCE", "HEALTH", "SPORTS", "ENTERTAINMENT", "NATION"]`, default `[]`
- `geoLocations`: string array (e.g. `["San Francisco", "India"]`), default `[]`
- `language`: 2-letter code, default `"en"`
- `country`: 2-letter uppercase ISO code, default `"US"`
- `timeRange`: enum `["all", "1h", "24h", "7d", "30d"]`, default `"7d"`
- `maxArticles`: integer (1–10000), default `100`
- `deduplicateByTitle`: boolean, default `true`
- `resolvePublisherUrl`: boolean, default `false`
- `extractArticleContent`: boolean, default `false`
- `concurrency`: integer 1–10, default `5`

## 4. Normalized Dataset Output Schema
`id`, `queryOrFeed`, `feedType` (`"search" | "topic" | "geo"`), `title`, `cleanTitle`, `sourceName`, `sourceUrl`, `googleNewsUrl`, `publisherUrl`, `publishedAt`, `snippet`, `articleText`, `articleMarkdown`, `wordCount`, `imageUrl`, `language`, `country`, `scrapedAt`.

## 5. Pay-Per-Event Charging & Spending Limit Compliance
- Never call `Actor.charge` for start events (`apify-actor-start` is automatic).
- Charge `Actor.charge({ eventName: 'article-extracted', count })` per written article, honoring `eventChargeLimitReached`.
- Write `SUMMARY` to default Key-Value Store (`{ feedsProcessed, articlesExtracted, duplicatesSkipped, articleFetchErrors, chargeLimitReached, durationMs }`).

## 6. Verification Requirements
- `npm test` (Vitest): RSS XML parsing, title/source splitting, Google News URL builder & `timeRange` operator logic, deduplication, HTML-to-Markdown extraction, PPE budget cap.
- `npm run build`: clean TypeScript compile on Node 22.
- `npm run smoke`: live run against Google News RSS for `"OpenAI"` + topic `"TECHNOLOGY"` returning real normalized articles.
- `Dockerfile` on `apify/actor-node:22`; build and verify container run cleanly.
- Store-ready `README.md` with pricing (`$0.50/1k` articles), n8n/Make/MCP integration snippet, and sample JSON output.
