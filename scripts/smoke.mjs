import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fields = JSON.parse(readFileSync('.actor/dataset_schema.json', 'utf8')).fields.required;

for (const [feedType, label, feedInput] of [
    ['search', 'OpenAI', { queries: ['OpenAI'] }],
    ['topic', 'TECHNOLOGY', { queries: [], topics: ['TECHNOLOGY'] }],
]) {
    const storage = mkdtempSync(join(tmpdir(), 'pistack-rss-smoke-'));
    try {
        const kvs = join(storage, 'key_value_stores', 'default');
        mkdirSync(kvs, { recursive: true });
        const testBilling = feedType === 'search';
        writeFileSync(join(kvs, 'INPUT.json'), JSON.stringify({
            ...feedInput, timeRange: 'all', maxArticles: testBilling ? 10 : 3,
        }));
        execFileSync(process.execPath, ['--max-old-space-size=128', 'dist/main.js'], {
            env: {
                PATH: process.env.PATH,
                APIFY_LOCAL_STORAGE_DIR: storage,
                CRAWLEE_STORAGE_DIR: storage,
                ...(testBilling ? { ACTOR_TEST_PAY_PER_EVENT: 'true', ACTOR_MAX_TOTAL_CHARGE_USD: '0.0015' } : {}),
            },
            stdio: 'inherit',
            timeout: 30_000,
        });
        const dataset = join(storage, 'datasets', 'default');
        const items = readdirSync(dataset).filter((file) => /^\d+\.json$/.test(file));
        assert.equal(items.length, 3);
        for (const file of items) {
            const item = JSON.parse(readFileSync(join(dataset, file), 'utf8'));
            assert.deepEqual(Object.keys(item).sort(), [...fields].sort());
            assert.equal(item.queryOrFeed, label);
            assert.equal(item.feedType, feedType);
            assert.match(item.id, /^[a-f0-9]{64}$/);
            assert.ok(item.cleanTitle && item.sourceName);
            assert.equal(new URL(item.googleNewsUrl).hostname, 'news.google.com');
            assert.equal(new Date(item.publishedAt).toISOString(), item.publishedAt);
        }
        const summary = JSON.parse(readFileSync(join(kvs, 'SUMMARY'), 'utf8'));
        assert.equal(summary.feedsProcessed, 1);
        assert.equal(summary.articlesExtracted, items.length);
        assert.equal(summary.chargeLimitReached, testBilling);
        if (testBilling) {
            const chargingLog = join(storage, 'datasets', 'charging-log');
            const records = readdirSync(chargingLog)
                .filter((file) => /^\d+\.json$/.test(file))
                .map((file) => JSON.parse(readFileSync(join(chargingLog, file), 'utf8')));
            const paidEvents = records.filter(({ eventPriceUsd }) => eventPriceUsd > 0);
            assert.deepEqual(paidEvents.map(({ eventName }) => eventName), ['article-extracted']);
            assert.equal(paidEvents[0].chargedCount, items.length);
            assert.ok(records.every(({ eventName }) => !['actor-start', 'apify-actor-start'].includes(eventName)));
        }
        console.log(`Live ${feedType} feed ${label} produced ${items.length} normalized articles.`);
    } finally {
        rmSync(storage, { recursive: true, force: true });
    }
}
