import { Response } from 'undici';
import { beforeEach, expect, it, vi } from 'vitest';
import { type Article } from '../src/feeds.js';
import { isPublicHttpUrl, publicRequest } from '../src/http.js';
import { decodeLegacyPublisherUrl, enrichArticle, extractArticle, parseGoogleDecodeResponse } from '../src/publisher.js';

vi.mock('../src/http.js', { spy: true });

const paragraph = 'The city council approved protected bicycle lanes after several months of public meetings. Staff will start work near schools and libraries in May, including new crosswalks and improved lighting.';
const html = `<!doctype html><html><head><title>City news</title><meta property="og:image" content="/news.jpg"></head>
<body><nav>Site navigation</nav><main><article><h1>City news</h1>
<p>${paragraph} <a href="/more">More details</a>.</p><p>${paragraph}</p>
</article></main><footer>Site footer</footer></body></html>`;
const legacyToken = (url: string) => {
    const bytes = Buffer.from(url);
    const length = bytes.length < 128 ? [bytes.length] : [bytes.length % 128 + 128, Math.floor(bytes.length / 128)];
    return Buffer.concat([Buffer.from([8, 19, 34, ...length]), bytes]).toString('base64url');
};
const decodeResponse = (url: string) =>
    `)]}'\n\n127\n${JSON.stringify([['wrb.fr', 'Fbv4je', JSON.stringify(['garturlres', url])]])}\n`;
const googleNewsUrl = 'https://news.google.com/rss/articles/CBMiDkFVX3lxTG9wYXF1ZQ';

beforeEach(() => vi.resetAllMocks());

it('decodes legacy multibyte protobuf lengths and rejects opaque or private destinations', () => {
    const url = `https://www.example.org/${'a'.repeat(150)}`;
    expect(decodeLegacyPublisherUrl(legacyToken(url))?.href).toBe(url);
    expect(decodeLegacyPublisherUrl(legacyToken('http://127.0.0.1/private'))).toBeNull();
    expect(decodeLegacyPublisherUrl(googleNewsUrl.split('/').at(-1)!)).toBeNull();
    expect(isPublicHttpUrl(new URL('http://[::ffff:169.254.169.254]'))).toBe(false);
    expect(isPublicHttpUrl(new URL('https://example.org'))).toBe(true);
});

it('extracts Markdown, text, word count, and image URL from publisher HTML', () => {
    const content = extractArticle(html, new URL('https://www.example.org/page'), 'en');
    expect(content?.articleText).toContain(paragraph);
    expect(content?.articleText).not.toMatch(/Site navigation|Site footer/);
    expect(content?.articleMarkdown).toContain('[More details](https://www.example.org/more)');
    expect(content?.imageUrl).toBe('https://www.example.org/news.jpg');
    expect(content?.wordCount).toBe(60);
});

it('resolves the Google public decode response and fetches the publisher with an independent timeout', async () => {
    const url = 'https://www.example.org/article';
    const request = vi.mocked(publicRequest)
        .mockResolvedValueOnce(new Response('<div data-n-a-ts="100" data-n-a-sg="sig"></div>'))
        .mockResolvedValueOnce(new Response(decodeResponse(url)))
        .mockResolvedValueOnce(new Response(html, { headers: { 'content-type': 'text/html; charset=UTF-8' } }));
    const article = { googleNewsUrl, language: 'en', country: 'US' } as Article;
    expect(parseGoogleDecodeResponse(decodeResponse(url))?.href).toBe(url);
    expect(await enrichArticle(article, true)).toBe(true);
    expect(article.publisherUrl).toBe(url);
    expect(article.articleMarkdown).toContain('[More details]');
    expect(request.mock.calls[1][0].pathname).toBe('/_/DotsSplashUi/data/batchexecute');
    expect(request.mock.calls[1][2]?.get('f.req')).toContain('garturlreq');
    expect(request.mock.calls[2][1]).not.toBe(request.mock.calls[1][1]);
});

it('handles Google redirects and preserves usable links when resolution or fetching fails', async () => {
    const url = 'https://www.example.org/article';
    const article = { googleNewsUrl, language: 'en', country: 'US', articleText: null } as Article;
    vi.mocked(publicRequest)
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: url } }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockRejectedValueOnce(new Error('Timeout'));
    expect(await enrichArticle(article, true)).toBe(false);
    expect(article.publisherUrl).toBe(url);
    expect(article.articleText).toBeNull();
    expect(await enrichArticle(article, false)).toBe(false);
    expect(article.publisherUrl).toBe(googleNewsUrl);
});
