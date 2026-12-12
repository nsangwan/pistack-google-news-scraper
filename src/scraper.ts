import { type Article, ArticleDeduplicator, buildFeeds, type Input, parseRss } from './feeds.js';
import { fetchRss } from './http.js';
import { enrichArticle } from './publisher.js';

export const articleEvent = 'article-extracted';

export interface Summary {
    feedsProcessed: number;
    articlesExtracted: number;
    duplicatesSkipped: number;
    articleFetchErrors: number;
    chargeLimitReached: boolean;
    durationMs: number;
}

interface ScraperServices {
    write: (articles: Article[]) => Promise<void>;
    saveSummary: (summary: Summary) => Promise<void>;
    billing?: {
        remaining: () => number;
        charge: (count: number) => Promise<{ chargedCount: number; eventChargeLimitReached: boolean }>;
    };
    warn: (message: string) => void;
    fetchFeed?: typeof fetchRss;
    enrich?: typeof enrichArticle;
}

export async function scrape(input: Input, services: ScraperServices): Promise<Summary> {
    const start = Date.now();
    const summary: Summary = {
        feedsProcessed: 0,
        articlesExtracted: 0,
        duplicatesSkipped: 0,
        articleFetchErrors: 0,
        chargeLimitReached: false,
        durationMs: 0,
    };
    const duplicate = new ArticleDeduplicator(input.deduplicateByTitle);
    const shouldEnrich = input.resolvePublisherUrl || input.extractArticleContent;
    const getFeed = services.fetchFeed ?? fetchRss;
    const enrich = services.enrich ?? enrichArticle;
    const remaining = () => services.billing?.remaining() ?? Infinity;
    try {
        summary.chargeLimitReached = remaining() < 1;
        const feeds = buildFeeds(input, start);
        let lastFeedError: unknown;
        for (const feed of feeds) {
            if (summary.chargeLimitReached || summary.articlesExtracted >= input.maxArticles) break;
            let articles: Article[];
            try {
                articles = parseRss(await getFeed(feed.url), feed, input);
                summary.feedsProcessed++;
            } catch (error) {
                lastFeedError = error;
                services.warn(`Could not read ${feed.type} feed "${feed.label}": ${String(error)}`);
                continue;
            }
            let offset = 0;
            while (offset < articles.length) {
                const affordable = remaining();
                const batchSize = Math.min(input.maxArticles - summary.articlesExtracted, affordable,
                    shouldEnrich ? input.concurrency : 100);
                if (batchSize < 1) {
                    summary.chargeLimitReached = affordable < 1;
                    break;
                }
                const batch: Article[] = [];
                while (batch.length < batchSize && offset < articles.length) {
                    const article = articles[offset++];
                    if (duplicate.accept(article)) batch.push(shouldEnrich ? { ...article } : article);
                    else summary.duplicatesSkipped++;
                }
                if (!batch.length) continue;
                if (shouldEnrich) {
                    const successes = await Promise.all(batch.map((article) => enrich(article, input.extractArticleContent)));
                    summary.articleFetchErrors += successes.filter((result) => !result).length;
                }
                // The single writer checks the budget before enrichment and bills after storage succeeds.
                await services.write(batch);
                summary.articlesExtracted += batch.length;
                if (services.billing) {
                    const charge = await services.billing.charge(batch.length);
                    summary.chargeLimitReached = charge.eventChargeLimitReached
                        || charge.chargedCount < batch.length || remaining() < 1;
                    if (summary.chargeLimitReached) break;
                }
            }
        }
        if (!summary.feedsProcessed && lastFeedError) throw new Error('All Google News RSS feeds failed.', { cause: lastFeedError });
        return summary;
    } finally {
        summary.durationMs = Date.now() - start;
        await services.saveSummary(summary);
    }
}
