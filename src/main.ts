import { Actor, log } from 'apify';
import { type Input, normalizeInput } from './feeds.js';
import { articleEvent, scrape } from './scraper.js';

const datasetEvent = 'apify-default-dataset-item';
// In local PPE mode the SDK prices unknown events at $1, including default dataset writes.
if (!process.env.APIFY_IS_AT_HOME && process.env.ACTOR_TEST_PAY_PER_EVENT === 'true' && !process.env.APIFY_ACTOR_PRICING_INFO) {
    process.env.APIFY_ACTOR_PRICING_INFO = JSON.stringify({
        pricingModel: 'PAY_PER_EVENT',
        pricingPerEvent: {
            actorChargeEvents: {
                [articleEvent]: { eventTitle: 'Article extracted', eventPriceUsd: 0.0005 },
                [datasetEvent]: { eventTitle: 'Default dataset item', eventPriceUsd: 0 },
            },
        },
    });
    process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS ??= '{}';
}

await Actor.main(async () => {
    const input = normalizeInput((await Actor.getInput<Partial<Input>>()) ?? {});
    const manager = Actor.getChargingManager();
    const pricing = manager.getPricingInfo();
    if (pricing.isPayPerEvent && Actor.isAtHome() && !Object.hasOwn(pricing.perEventPrices, articleEvent)) {
        throw new Error(`Configure the "${articleEvent}" event in Apify Actor monetization settings.`);
    }
    if (pricing.perEventPrices[datasetEvent] > 0) {
        throw new Error(`Disable the "${datasetEvent}" event to avoid billing twice for dataset items.`);
    }
    const billing = pricing.isPayPerEvent ? {
        remaining: () => manager.calculateMaxEventChargeCountWithinLimit(articleEvent),
        charge: (count: number) => Actor.charge({ eventName: articleEvent, count }),
    } : undefined;
    const dataset = await Actor.openDataset();
    const summary = await scrape(input, {
        write: (articles) => dataset.pushData(articles),
        saveSummary: (summary) => Actor.setValue('SUMMARY', summary),
        billing,
        warn: (message) => log.warning(message),
    });
    log.info('Scrape finished', { ...summary, peakRssMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1) });
});
