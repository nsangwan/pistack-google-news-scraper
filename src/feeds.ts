import { createHash } from 'node:crypto';
import { load } from 'cheerio/slim';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export const topics = [
    'TOP_STORIES', 'WORLD', 'BUSINESS', 'TECHNOLOGY', 'SCIENCE', 'HEALTH', 'SPORTS', 'ENTERTAINMENT', 'NATION',
] as const;
const rangeHours = { '1h': 1, '24h': 24, '7d': 168, '30d': 720 };
type TimeRange = 'all' | keyof typeof rangeHours;

export interface Input {
    queries: string[];
    topics: (typeof topics)[number][];
    geoLocations: string[];
    language: string;
    country: string;
    timeRange: TimeRange;
    maxArticles: number;
    deduplicateByTitle: boolean;
    resolvePublisherUrl: boolean;
    extractArticleContent: boolean;
    concurrency: number;
}

const defaults: Input = {
    queries: ['artificial intelligence'],
    topics: [],
    geoLocations: [],
    language: 'en',
    country: 'US',
    timeRange: '7d',
    maxArticles: 100,
    deduplicateByTitle: true,
    resolvePublisherUrl: false,
    extractArticleContent: false,
    concurrency: 5,
};

export function normalizeInput(raw: Partial<Input>): Input {
    const input = { ...defaults, ...raw };
    for (const key of ['queries', 'topics', 'geoLocations'] as const) {
        if (!Array.isArray(input[key]) || !input[key].every((value) => typeof value === 'string' && value.trim())) {
            throw new Error(`${key} must be an array of nonblank strings.`);
        }
    }
    if (!input.topics.every((topic) => topics.includes(topic))) throw new Error('Invalid topic.');
    if (typeof input.language !== 'string' || !/^[a-z]{2}$/i.test(input.language)) throw new Error('Invalid language.');
    if (typeof input.country !== 'string' || !/^[A-Z]{2}$/.test(input.country)) throw new Error('Invalid country.');
    if (input.timeRange !== 'all' && !Object.hasOwn(rangeHours, input.timeRange)) throw new Error('Invalid timeRange.');
    for (const [key, maximum] of [['maxArticles', 10000], ['concurrency', 10]] as const) {
        if (!Number.isInteger(input[key]) || input[key] < 1 || input[key] > maximum) throw new Error(`Invalid ${key}.`);
    }
    for (const key of ['deduplicateByTitle', 'resolvePublisherUrl', 'extractArticleContent'] as const) {
        if (typeof input[key] !== 'boolean') throw new Error(`Invalid ${key}.`);
    }
    input.language = input.language.toLowerCase();
    return input;
}

export interface Feed {
    label: string;
    type: 'search' | 'topic' | 'geo';
    url: URL;
    cutoff: number | null;
}

export interface Article {
    id: string;
    queryOrFeed: string;
    feedType: Feed['type'];
    title: string;
    cleanTitle: string;
    sourceName: string | null;
    sourceUrl: string | null;
    googleNewsUrl: string;
    publisherUrl: string | null;
    publishedAt: string | null;
    snippet: string;
    articleText: string | null;
    articleMarkdown: string | null;
    wordCount: number | null;
    imageUrl: string | null;
    language: string;
    country: string;
    scrapedAt: string;
}

export function buildFeeds(input: Input, now = Date.now()): Feed[] {
    const queryList = [...new Set(input.queries.map((value) => value.trim()))];
    const topicList = [...new Set(input.topics)];
    const geoList = [...new Set(input.geoLocations.map((value) => value.trim()))];
    const cutoff = input.timeRange === 'all' ? null : now - rangeHours[input.timeRange] * 3_600_000;
    const feeds: Feed[] = [];
    const add = (label: string, type: Feed['type'], path: string, query?: string, explicitDates = false) => {
        const url = new URL(path, 'https://news.google.com');
        if (query !== undefined) url.searchParams.set('q', query);
        url.searchParams.set('hl', `${input.language}-${input.country}`);
        url.searchParams.set('gl', input.country);
        url.searchParams.set('ceid', `${input.country}:${input.language}`);
        feeds.push({ label, type, url, cutoff: explicitDates ? null : cutoff });
    };
    for (const query of queryList) {
        const unquoted = query.replace(/"(?:[^"\\]|\\.)*"/g, ' ');
        const explicitDates = /(?:^|[\s(])(?:when|before|after):\S/i.test(unquoted);
        const search = cutoff === null || explicitDates ? query : `${query} when:${input.timeRange}`;
        add(query, 'search', '/rss/search', search, explicitDates);
    }
    for (const topic of topicList) {
        add(topic, 'topic', topic === 'TOP_STORIES' ? '/rss' : `/rss/headlines/section/topic/${topic}`);
    }
    for (const geo of geoList) {
        add(geo, 'geo', `/rss/headlines/section/geo/${encodeURIComponent(geo)}`);
    }
    return feeds;
}

interface RssItem {
    title?: string;
    link?: string;
    guid?: string | { '#text'?: string };
    pubDate?: string;
    description?: string;
    source?: string | { '#text'?: string; '@_url'?: string };
}

const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    isArray: (_name, path) => path === 'rss.channel.item',
});

export function httpUrl(value: unknown, base?: string): URL | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
        const url = new URL(value, base);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url;
    } catch {
        return null;
    }
    return null;
}

function snippetText(html: string): string {
    const $ = load(html, {}, false);
    $('script, style, template').remove();
    $('br').replaceWith(' ');
    $('p, li, div').append(' ');
    return $.root().text().replace(/\s+/g, ' ').trim();
}

export function splitTitle(title: string, sourceName: string | null): string {
    if (!sourceName) return title;
    const suffix = ` - ${sourceName}`;
    if (title.length > suffix.length && title.toLowerCase().endsWith(suffix.toLowerCase())) {
        return title.slice(0, -suffix.length);
    }
    return title;
}

export function parseRss(xml: string, feed: Feed, input: Input, now = new Date()): Article[] {
    if (/<!DOCTYPE/i.test(xml) || XMLValidator.validate(xml) !== true) throw new Error('Invalid RSS XML.');
    const channel = parser.parse(xml).rss?.channel;
    if (!channel || typeof channel !== 'object') throw new Error('RSS channel is missing.');
    const articles: Article[] = [];
    for (const item of (channel.item ?? []) as RssItem[]) {
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const link = httpUrl(item.link);
        if (!title || !link) continue;
        const sourceName = (typeof item.source === 'string' ? item.source : item.source?.['#text'])?.trim() || null;
        const sourceUrl = typeof item.source === 'object' ? httpUrl(item.source['@_url'])?.href ?? null : null;
        const timestamp = Date.parse(item.pubDate ?? '');
        if (feed.cutoff !== null && (!Number.isFinite(timestamp) || timestamp < feed.cutoff)) continue;
        const guid = typeof item.guid === 'string' ? item.guid : item.guid?.['#text'];
        link.hash = '';
        const identity = guid || (link.hostname === 'news.google.com' ? link.origin + link.pathname : link.href);
        articles.push({
            id: createHash('sha256').update(identity).digest('hex'),
            queryOrFeed: feed.label,
            feedType: feed.type,
            title,
            cleanTitle: splitTitle(title, sourceName),
            sourceName,
            sourceUrl,
            googleNewsUrl: link.href,
            publisherUrl: null,
            publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
            snippet: typeof item.description === 'string' ? snippetText(item.description) : '',
            articleText: null,
            articleMarkdown: null,
            wordCount: null,
            imageUrl: null,
            language: input.language,
            country: input.country,
            scrapedAt: now.toISOString(),
        });
    }
    return articles;
}

export class ArticleDeduplicator {
    private readonly ids = new Set<string>();
    private readonly titles = new Set<string>();

    constructor(private readonly byTitle: boolean) {}

    accept(article: Article): boolean {
        if (this.ids.has(article.id)) return false;
        if (this.byTitle) {
            const title = article.cleanTitle.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
            if (this.titles.has(title)) return false;
            this.titles.add(title);
        }
        this.ids.add(article.id);
        return true;
    }
}
