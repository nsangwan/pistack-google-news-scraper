import { expect, it, vi } from 'vitest';
import { normalizeInput } from '../src/feeds.js';
import { scrape } from '../src/scraper.js';

const feedXml = `<rss><channel><title>News</title>${[1, 2, 3, 4].map((id) =>
    `<item><title>Headline ${id}</title><link>https://news.google.com/rss/articles/${id}</link></item>`,
).join('')}</channel></rss>`;
const input = normalizeInput({ timeRange: 'all', resolvePublisherUrl: true });

function mockServices(remaining: number) {
    return {
        write: vi.fn(async () => {}),
        saveSummary: vi.fn(async () => {}),
        warn: vi.fn(),
        fetchFeed: vi.fn(async () => feedXml),
        enrich: vi.fn(async () => true),
        billing: {
            remaining: () => remaining,
            charge: vi.fn(async (count: number) => {
                remaining -= count;
                return { chargedCount: count, eventChargeLimitReached: remaining === 0 };
            }),
        },
    };
}

it('caps results, enrichment and charges at the affordable count', async () => {
    const services = mockServices(2);
    const summary = await scrape(input, services);
    expect(services.write).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ title: 'Headline 1' }), expect.objectContaining({ title: 'Headline 2' }),
    ]);
    expect(services.enrich).toHaveBeenCalledTimes(2);
    expect(services.billing.charge).toHaveBeenCalledExactlyOnceWith(2);
    expect(services.write).toHaveBeenCalledBefore(services.billing.charge);
    expect(summary).toMatchObject({ feedsProcessed: 1, articlesExtracted: 2, chargeLimitReached: true });
    expect(services.saveSummary).toHaveBeenCalledExactlyOnceWith(summary);
});

it('skips fetching, writing and billing when the budget is exhausted at startup', async () => {
    const services = mockServices(0);
    expect(await scrape(input, services)).toMatchObject({ articlesExtracted: 0, chargeLimitReached: true });
    expect(services.fetchFeed).not.toHaveBeenCalled();
    expect(services.write).not.toHaveBeenCalled();
    expect(services.billing.charge).not.toHaveBeenCalled();
});

it('keeps metadata on publisher failure and stops when the charge response signals the limit', async () => {
    const services = mockServices(100);
    services.enrich.mockResolvedValue(false);
    services.billing.charge.mockResolvedValue({ chargedCount: 1, eventChargeLimitReached: true });
    const summary = await scrape({ ...input, concurrency: 1 }, services);
    expect(summary).toMatchObject({ articlesExtracted: 1, articleFetchErrors: 1, chargeLimitReached: true });
    expect(services.write).toHaveBeenCalledTimes(1);
    expect(services.billing.charge).toHaveBeenCalledTimes(1);
});

it('does not charge when the dataset write fails', async () => {
    const services = mockServices(5);
    services.write.mockRejectedValue(new Error('Dataset unavailable'));
    await expect(scrape(input, services)).rejects.toThrow('Dataset unavailable');
    expect(services.billing.charge).not.toHaveBeenCalled();
    expect(services.saveSummary).toHaveBeenCalledWith(expect.objectContaining({ articlesExtracted: 0 }));
});

it('continues after a failed feed and deduplicates results across the remaining feeds', async () => {
    const services = mockServices(10);
    services.fetchFeed.mockRejectedValueOnce(new Error('RSS timeout'));
    const summary = await scrape({ ...input, topics: ['TOP_STORIES', 'TECHNOLOGY'] }, services);
    expect(summary).toMatchObject({ feedsProcessed: 2, articlesExtracted: 4, duplicatesSkipped: 4 });
    expect(services.warn).toHaveBeenCalledTimes(1);
});
