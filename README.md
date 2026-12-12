# PiStack Google News RSS & Article Intelligence Scraper

Monitor keywords, companies, topics, and locations with Google News RSS. Each dataset row contains a normalized headline, source, publication time, and Google News URL. Enable publisher URL resolution or extract article text and Markdown for research, monitoring, and AI workflows.

## Run the Actor

```json
{
  "queries": ["OpenAI", "\"Atlassian Forge\" site:atlassian.com"],
  "topics": ["TECHNOLOGY"],
  "geoLocations": ["San Francisco"],
  "language": "en",
  "country": "US",
  "timeRange": "7d",
  "maxArticles": 100,
  "resolvePublisherUrl": true,
  "extractArticleContent": false
}
```

| Input | Behavior |
| --- | --- |
| `queries` | Keyword searches. Defaults to `["artificial intelligence"]`. Set `[]` for topic or location feeds alone. |
| `topics` | `TOP_STORIES`, `WORLD`, `BUSINESS`, `TECHNOLOGY`, `SCIENCE`, `HEALTH`, `SPORTS`, `ENTERTAINMENT`, or `NATION`. Defaults to `[]`. |
| `geoLocations` | Cities and countries, such as `["San Francisco", "India"]`. Defaults to `[]`. |
| `language`, `country` | Two-letter edition codes. Default to `en` and `US`. Use uppercase country codes. |
| `timeRange` | `all`, `1h`, `24h`, `7d`, or `30d`. Defaults to `7d`. An explicit `when:`, `before:`, or `after:` operator takes precedence for its query. |
| `maxArticles` | Global result limit from 1 to 10,000. Defaults to 100. The Actor processes queries, then topics, then locations in input order until it reaches the limit or runs out of results. |
| `deduplicateByTitle` | Defaults to `true`. Collapses headlines across feeds by their normalized title. Duplicate article IDs are always skipped. |
| `resolvePublisherUrl` | Defaults to `false`. Tries to resolve the original article URL and falls back to the Google News link. |
| `extractArticleContent` | Defaults to `false`. Resolves the publisher URL and extracts text, Markdown, word count, and the Open Graph image from accessible publisher HTML. |
| `concurrency` | Maximum parallel article enrichments, from 1 to 10. Defaults to 5. Publisher requests have an eight-second timeout. |

Google News controls which articles appear in each RSS feed. Publisher pages that are blocked, gated, time out, require JavaScript, or exceed the 1 MiB HTML limit can still produce a metadata row with empty content fields.

## Pricing

| Event | Price |
| --- | --- |
| Run start (`apify-actor-start`) | $0.001 per run, charged automatically by Apify |
| Article extracted (`article-extracted`) | $0.0005 per dataset row, or **$0.50 per 1,000 articles** before Store discounts. Eligible tiers can pay as little as $0.35 per 1,000. |

Set a maximum charge in Apify's run options to cap spending. A row with publisher metadata and empty content fields is billed as one extracted article.

## Sample dataset row

```json
{
  "id": "971a1e044c78d69b8a35f49f17aa2727e81cc7d5dfa689e8b67315c8e50f76f7",
  "queryOrFeed": "OpenAI",
  "feedType": "search",
  "title": "OpenAI adds a new research feature - Example News",
  "cleanTitle": "OpenAI adds a new research feature",
  "sourceName": "Example News",
  "sourceUrl": "https://example.com/",
  "googleNewsUrl": "https://news.google.com/rss/articles/CBMiExample",
  "publisherUrl": "https://example.com/technology/new-research-feature",
  "publishedAt": "2026-01-15T08:17:00.000Z",
  "snippet": "The feature is rolling out this week.",
  "articleText": "OpenAI introduced the feature this week. It is available to subscribers.",
  "articleMarkdown": "OpenAI introduced the feature this week. It is available to **subscribers**.",
  "wordCount": 12,
  "imageUrl": "https://example.com/images/research.jpg",
  "language": "en",
  "country": "US",
  "scrapedAt": "2026-01-15T12:42:31.000Z"
}
```

Read the `SUMMARY` record in the default key-value store for `feedsProcessed`, `articlesExtracted`, `duplicatesSkipped`, `articleFetchErrors`, `chargeLimitReached`, and `durationMs`. Publisher resolution and content extraction failures count once per affected row.

## n8n, Make, and MCP

Use this HTTP request in n8n's **HTTP Request** node or Make's **HTTP > Make a request** module. Replace `ACTOR_ID` with the Actor ID or the `owner~google-news-scraper` name from Apify. Store the Apify token in the workflow's credentials.

```bash
curl --fail-with-body -X POST \
  "https://api.apify.com/v2/actors/${ACTOR_ID}/run-sync-get-dataset-items?maxTotalChargeUsd=0.05" \
  -H "Authorization: Bearer ${APIFY_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"queries":["OpenAI"],"timeRange":"24h","maxArticles":25}'
```

For larger runs, start the Actor asynchronously and read the default dataset after it finishes.

Connect your MCP client to the [Apify MCP server](https://docs.apify.com/mcp) and call `call-actor` with the published Actor name. Replace `<owner>` with the publishing account.

```json
{
  "actor": "<owner>/google-news-scraper",
  "input": { "queries": ["OpenAI"], "timeRange": "24h", "maxArticles": 25 },
  "callOptions": { "maxTotalChargeUsd": 0.05 }
}
```

Use `get-dataset-items` with the run's `defaultDatasetId` to read the results once the run succeeds.

## Local development and Store setup

```bash
export PATH="/usr/local/bin:$PATH"
npm ci
npm test
npm run build
npm run smoke
apify validate-schema
docker build -t google-news-scraper .
docker run --rm --memory=256m --memory-swap=256m google-news-scraper
```

In Apify Console, select **Pay per event**. Enable the automatic `apify-actor-start` event at $0.001, add `article-extracted` as the primary event at $0.0005, configure the eligible tier discounts, and disable `apify-default-dataset-item`. The [Apify monetization settings](https://docs.apify.com/actors/monetize/set-up-monetization) control Store prices. Use the supplied icon at `docs/icon-256.jpg` for the listing.
