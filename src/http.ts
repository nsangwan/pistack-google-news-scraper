import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch } from 'undici';
import ipaddr from 'ipaddr.js';

export const redirectStatuses = new Set([301, 302, 303, 307, 308]);

function isPublicAddress(address: string): boolean {
    const ip = ipaddr.process(address);
    return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3));
}

const dispatcher = new Agent({
    connections: 2,
    keepAliveTimeout: 1_000,
    connect: {
        lookup(hostname, options, callback) {
            lookup(hostname, { ...options, all: true }, (error, results) => {
                if (error) return callback(error, '', 0);
                const addresses = results.filter(({ address }) => isPublicAddress(address));
                if (!addresses.length) {
                    return callback(new Error('Host has no public address.'), '', 0);
                }
                if (options.all) return callback(null, addresses);
                return callback(null, addresses[0].address, addresses[0].family);
            });
        },
    },
});

export function isPublicHttpUrl(url: URL): boolean {
    const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
        && !url.port && !hostname.endsWith('.localhost') && hostname !== 'localhost'
        && (!isIP(hostname) || isPublicAddress(hostname));
}

export function publicRequest(url: URL, signal: AbortSignal, body?: URLSearchParams) {
    if (!isPublicHttpUrl(url)) throw new Error('URL must use a public HTTP or HTTPS address.');
    return fetch(url, {
        dispatcher,
        redirect: 'manual',
        signal,
        method: body ? 'POST' : 'GET',
        body,
    });
}

export async function readText(
    response: Awaited<ReturnType<typeof publicRequest>>,
    maxBytes: number,
): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return text + decoder.decode();
            bytes += value.byteLength;
            if (bytes > maxBytes) throw new Error('HTTP response exceeds the size limit.');
            text += decoder.decode(value, { stream: true });
        }
    } finally {
        await reader.cancel().catch(() => {});
    }
}

export async function fetchRss(url: URL): Promise<string> {
    const signal = AbortSignal.timeout(8_000);
    for (let redirects = 0; redirects <= 5; redirects++) {
        const response = await publicRequest(url, signal);
        if (response.status === 200) return readText(response, 2 * 1024 * 1024);
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!redirectStatuses.has(response.status) || !location) {
            throw new Error(`RSS returned HTTP ${response.status}.`);
        }
        const nextUrl = new URL(location, url);
        if (nextUrl.origin !== 'https://news.google.com') throw new Error('RSS redirected outside Google News.');
        url = nextUrl;
    }
    throw new Error('RSS exceeded the redirect limit.');
}
