import { Readability } from '@mozilla/readability';
import { load } from 'cheerio/slim';
import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';
import { type Article, httpUrl } from './feeds.js';
import { isPublicHttpUrl, publicRequest, readText, redirectStatuses } from './http.js';

const googleNews = 'news.google.com';
const timeoutMs = 8_000;
const maxHtmlBytes = 1024 * 1024;
const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });
const wordSegmenters = new Map<string, Intl.Segmenter>();

function publisherLink(value: unknown, base?: string): URL | null {
    const url = httpUrl(value, base);
    if (!url || !isPublicHttpUrl(url)) return null;
    const host = url.hostname.replace(/\.$/, '');
    if (host === googleNews || host === 'consent.google.com' || host === 'accounts.google.com') return null;
    return url;
}

function readVarint(bytes: Buffer, offset: number): [number, number] {
    let value = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
        const byte = bytes[offset++];
        value += (byte & 127) * 2 ** shift;
        if (byte < 128) return [value, offset];
    }
    throw new Error('Invalid protobuf varint.');
}

export function decodeLegacyPublisherUrl(token: string): URL | null {
    if (!/^CBMi[A-Za-z0-9_-]+$/.test(token)) return null;
    const bytes = Buffer.from(token, 'base64url');
    // Legacy envelopes start with field 1 (08 13) and then field 4 (22), the URL.
    if (bytes[0] !== 8 || bytes[1] !== 19 || bytes[2] !== 34) return null;
    try {
        const [length, offset] = readVarint(bytes, 3);
        if (!length || offset + length > bytes.length) return null;
        return publisherLink(bytes.toString('utf8', offset, offset + length));
    } catch {
        return null;
    }
}

export function parseGoogleDecodeResponse(text: string): URL | null {
    // The response has an XSSI guard followed by JSON lines, optionally prefixed with frame sizes.
    for (const line of text.split('\n')) {
        if (!line.trimStart().startsWith('[')) continue;
        try {
            const rows: unknown = JSON.parse(line);
            if (!Array.isArray(rows)) continue;
            for (const row of rows) {
                if (!Array.isArray(row) || row[0] !== 'wrb.fr' || row[1] !== 'Fbv4je' || typeof row[2] !== 'string') continue;
                const payload: unknown = JSON.parse(row[2]);
                if (Array.isArray(payload) && payload[0] === 'garturlres') return publisherLink(payload[1]);
            }
        } catch {
            continue;
        }
    }
    return null;
}

export async function resolvePublisherUrl(article: Article): Promise<URL | null> {
    const googleUrl = new URL(article.googleNewsUrl);
    if (googleUrl.hostname !== googleNews) return publisherLink(googleUrl.href);
    const token = googleUrl.pathname.match(/\/(?:articles|read)\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    if (!token) return null;
    const legacyUrl = decodeLegacyPublisherUrl(token);
    if (legacyUrl) return legacyUrl;

    const locale = `${article.language}-${article.country}`;
    const edition = `${article.country}:${article.language}`;
    const splash = new URL(`https://${googleNews}/rss/articles/${token}`);
    splash.search = new URLSearchParams({ hl: locale, gl: article.country, ceid: edition }).toString();
    const response = await publicRequest(splash, AbortSignal.timeout(timeoutMs));
    if (redirectStatuses.has(response.status)) {
        await response.body?.cancel();
        return publisherLink(response.headers.get('location'), splash.href);
    }
    if (response.status !== 200) {
        await response.body?.cancel();
        return null;
    }
    const $ = load(await readText(response, maxHtmlBytes));
    const data = $('[data-n-a-sg][data-n-a-ts]').first();
    const signature = data.attr('data-n-a-sg');
    const timestamp = Number(data.attr('data-n-a-ts'));
    if (!signature || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;

    const context = [
        [locale, article.country, ['FINANCE_TOP_INDICES', 'WEB_TEST_1_0_0'], null, null, 1, 1, edition, null, 180,
            null, null, null, null, null, 0, null, null, [1608992183, 723341000]],
        locale, article.country, 1, [2, 3, 4, 8], 1, 0, '655000234', 0, 0, null, 0,
    ];
    const request = ['garturlreq', context, data.attr('data-n-a-id') || token, timestamp, signature];
    const body = new URLSearchParams({ 'f.req': JSON.stringify([[['Fbv4je', JSON.stringify(request), null, 'generic']]]) });
    const rpc = new URL(`https://${googleNews}/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je`);
    const decoded = await publicRequest(rpc, AbortSignal.timeout(timeoutMs), body);
    if (decoded.status !== 200) {
        await decoded.body?.cancel();
        return null;
    }
    return parseGoogleDecodeResponse(await readText(decoded, 128 * 1024));
}

export function extractArticle(html: string, url: URL, language: string) {
    // Reject unusually dense markup before allocating a DOM under the Actor's memory limit.
    let tags = 0;
    for (let index = html.indexOf('<'); index !== -1; index = html.indexOf('<', index + 1)) {
        if (++tags > 30_000) return null;
    }
    const { document } = parseHTML(html);
    const image = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
    const imageUrl = httpUrl(image, url.href)?.href ?? null;
    const result = new Readability(document, { maxElemsToParse: 15_000, charThreshold: 200 }).parse();
    if (!result?.content) return null;
    const $ = load(result.content, {}, false);
    $('a[href], img[src]').each((_, element) => {
        const attribute = element.name === 'a' ? 'href' : 'src';
        const target = httpUrl($(element).attr(attribute), url.href);
        if (target) $(element).attr(attribute, target.href);
        else $(element).removeAttr(attribute);
    });
    const articleMarkdown = turndown.turndown($.html()).trim();
    // Add boundaries between block elements before stripping markup so adjacent paragraphs keep separate words.
    $('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr, div').append('\n\n');
    $('br').replaceWith('\n');
    const articleText = $.root().text().replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!articleText || !articleMarkdown) return null;
    let segmenter = wordSegmenters.get(language);
    if (!segmenter) {
        segmenter = new Intl.Segmenter(language, { granularity: 'word' });
        wordSegmenters.set(language, segmenter);
    }
    let wordCount = 0;
    for (const word of segmenter.segment(articleText)) {
        if (word.isWordLike) wordCount++;
    }
    return { articleText, articleMarkdown, wordCount, imageUrl };
}

export async function enrichArticle(article: Article, extract: boolean): Promise<boolean> {
    article.publisherUrl = article.googleNewsUrl;
    try {
        let url = await resolvePublisherUrl(article);
        if (!url) return false;
        article.publisherUrl = url.href;
        if (!extract) return true;
        const signal = AbortSignal.timeout(timeoutMs);
        for (let redirects = 0; redirects <= 5; redirects++) {
            const response = await publicRequest(url, signal);
            if (redirectStatuses.has(response.status)) {
                await response.body?.cancel();
                url = publisherLink(response.headers.get('location'), url.href);
                if (!url) return false;
                continue;
            }
            if (response.status !== 200 || !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
                await response.body?.cancel();
                return false;
            }
            article.publisherUrl = url.href;
            const content = extractArticle(await readText(response, maxHtmlBytes), url, article.language);
            if (!content) return false;
            Object.assign(article, content);
            return true;
        }
    } catch {
        return false;
    }
    return false;
}
