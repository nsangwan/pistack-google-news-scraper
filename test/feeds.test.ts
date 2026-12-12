import { describe, expect, it } from 'vitest';
import { ArticleDeduplicator, buildFeeds, normalizeInput, parseRss, splitTitle } from '../src/feeds.js';

const now = new Date('2026-01-02T12:00:00Z');
const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>News</title>
<item>
  <title>Energy &amp; jobs - The Daily - US</title>
  <link>https://news.google.com/rss/articles/abc?oc=5</link>
  <guid isPermaLink="false">001</guid>
  <pubDate>Fri, 02 Jan 2026 11:30:00 GMT</pubDate>
  <source url="https://example.com/">The Daily - US</source>
  <description>&lt;p&gt;Energy &amp;amp; jobs.&lt;/p&gt;&lt;p&gt;Read more.&lt;/p&gt;</description>
</item>
<item>
  <title>Earlier headline</title><link>https://news.google.com/rss/articles/def</link>
  <pubDate>Tue, 30 Dec 2025 14:00:00 GMT</pubDate>
  <description><![CDATA[<b>Earlier</b><br>news.]]></description>
</item>
<item><title>Missing date</title><link>https://news.google.com/rss/articles/xyz</link></item>
</channel></rss>`;

describe('feed routing', () => {
    it('encodes query operators, localized topics, and locations', () => {
        const input = normalizeInput({
            queries: ['site:example.com "wind power"'],
            topics: ['TOP_STORIES', 'TECHNOLOGY'],
            geoLocations: ['São Paulo', 'São Paulo'],
            language: 'pt',
            country: 'BR',
            timeRange: '24h',
        });
        const [search, top, topic, geo] = buildFeeds(input, now.getTime());
        expect(search.url.origin + search.url.pathname).toBe('https://news.google.com/rss/search');
        expect(search.url.searchParams.get('q')).toBe('site:example.com "wind power" when:24h');
        expect(Object.fromEntries(geo.url.searchParams)).toEqual({ hl: 'pt-BR', gl: 'BR', ceid: 'BR:pt' });
        expect(top.url.pathname).toBe('/rss');
        expect(topic.url.pathname).toBe('/rss/headlines/section/topic/TECHNOLOGY');
        expect(geo.url.pathname).toBe('/rss/headlines/section/geo/S%C3%A3o%20Paulo');
        expect(buildFeeds(input)).toHaveLength(4);
    });

    it('preserves explicit date operators and ignores ones inside quoted terms', () => {
        const input = normalizeInput({ queries: ['AI when:7d', 'AI after:2025-01-01', '"when:7d" AI'], timeRange: '1h' });
        const feeds = buildFeeds(input, now.getTime());
        expect(feeds.map((feed) => feed.url.searchParams.get('q'))).toEqual([
            'AI when:7d', 'AI after:2025-01-01', '"when:7d" AI when:1h',
        ]);
        expect(feeds.map((feed) => feed.cutoff)).toEqual([null, null, now.getTime() - 3_600_000]);
        expect(buildFeeds(normalizeInput({ timeRange: 'all' }))[0].url.searchParams.get('q')).toBe('artificial intelligence');
    });
});

describe('RSS and deduplication', () => {
    it('normalizes RSS markup, title, publisher, timestamps, and missing data', () => {
        const input = normalizeInput({ queries: ['energy'], timeRange: 'all' });
        const articles = parseRss(rss, buildFeeds(input)[0], input, now);
        expect(articles).toHaveLength(3);
        expect(articles[0]).toMatchObject({
            queryOrFeed: 'energy',
            feedType: 'search',
            title: 'Energy & jobs - The Daily - US',
            cleanTitle: 'Energy & jobs',
            publishedAt: '2026-01-02T11:30:00.000Z',
            scrapedAt: now.toISOString(),
            sourceName: 'The Daily - US',
            sourceUrl: 'https://example.com/',
            snippet: 'Energy & jobs. Read more.',
            publisherUrl: null,
            articleText: null,
        });
        expect(articles[0].id).toMatch(/^[a-f0-9]{64}$/);
        expect(articles[1].snippet).toBe('Earlier news.');
        expect(articles[2].publishedAt).toBeNull();
        expect(splitTitle('The Daily - An unrelated suffix', 'The Daily')).toBe('The Daily - An unrelated suffix');
    });

    it('filters old and undated items using the publication window', () => {
        const input = normalizeInput({ timeRange: '1h' });
        const [feed] = buildFeeds(input, now.getTime());
        expect(parseRss(rss, feed, input, now).map((item) => item.cleanTitle)).toEqual(['Energy & jobs']);
        expect(() => parseRss('<html>forbidden</html>', feed, input)).toThrow('RSS channel');
        expect(() => parseRss('<rss>', feed, input)).toThrow('Invalid RSS XML');
    });

    it('always deduplicates IDs and optionally deduplicates normalized headlines', () => {
        const input = normalizeInput({ timeRange: 'all' });
        const [article] = parseRss(rss, buildFeeds(input)[0], input, now);
        const sameId = { ...article, cleanTitle: 'Other title' };
        const sameTitle = { ...article, id: 'another-id', cleanTitle: 'Energy  & JOBS' };
        for (const byTitle of [true, false]) {
            const dedup = new ArticleDeduplicator(byTitle);
            expect(dedup.accept(article)).toBe(true);
            expect(dedup.accept(sameId)).toBe(false);
            expect(dedup.accept(sameTitle)).toBe(!byTitle);
        }
    });
});
