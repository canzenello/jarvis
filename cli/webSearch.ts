import axios from 'axios';
import * as cheerio from 'cheerio';
import chalk from 'chalk';

export interface ISearchResultItem {
    title: string;
    url: string;
    snippet: string;
}

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
};

const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
    'is', 'are', 'was', 'were', 'what', 'whats', 'latest', 'today', 'news', 'about'
]);

let braveCooldownUntil = 0;

/** Decode Bing's base64 `u=a1...` redirect URLs into the real destination URL. */
export function decodeBingUrl(href: string): string {
    if (!href) return '';
    const match = href.match(/[?&]u=a1([a-zA-Z0-9_-]+)/);
    if (match) {
        try {
            const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
            return Buffer.from(b64, 'base64').toString('utf-8');
        } catch {}
    }
    return href;
}

/** Decode DuckDuckGo's `/l/?uddg=...` redirect URLs into the real destination URL. */
export function decodeDuckDuckGoUrl(href: string): string {
    if (!href) return '';
    try {
        const normalized = href.startsWith('//') ? 'https:' + href : href.startsWith('/') ? 'https://duckduckgo.com' + href : href;
        const parsed = new URL(normalized);
        const uddg = parsed.searchParams.get('uddg');
        if (uddg && uddg.startsWith('http')) return uddg;
        if (normalized.startsWith('http') && !parsed.hostname.includes('duckduckgo.com')) return normalized;
    } catch {}
    return '';
}

export function isNewsLikeQuery(query: string): boolean {
    return /\b(news|headlines?|latest|breaking|current events|stock|shares|trial|announce[ds]?|update|today|this week|this month)\b/i.test(query);
}

/** Parse Google News RSS search XML into clean result items. */
export function parseGoogleNewsRss(xml: string, maxResults = 5): ISearchResultItem[] {
    if (!xml) return [];
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: ISearchResultItem[] = [];
    $('item').each((_i, elem) => {
        if (items.length >= maxResults) return false;
        const title = $(elem).find('title').first().text().trim();
        const url = $(elem).find('link').first().text().trim();
        const source = $(elem).find('source').first().text().trim();
        const pubDate = $(elem).find('pubDate').first().text().trim();
        const descRaw = $(elem).find('description').first().text().trim();
        const descText = descRaw ? cheerio.load(descRaw).text().trim() : '';
        if (title && url && url.startsWith('http')) {
            const meta = [source, pubDate].filter(Boolean).join(' • ');
            const snippet = meta ? `${meta}${descText ? ' — ' + descText : ''}` : (descText || title);
            items.push({ title, url, snippet: snippet.slice(0, 320) });
        }
        return;
    });
    return items;
}

/** Parse Brave Search HTML results. */
export function parseBraveHtml(html: string, maxResults = 5): ISearchResultItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: ISearchResultItem[] = [];
    $('.snippet[data-type="web"]').slice(0, maxResults).each((_i, elem) => {
        const title = $(elem).find('.title').text().trim();
        const link = $(elem).find('a').first().attr('href') || '';
        const snippet = $(elem).find('.snippet-description, [class*="description"], [class*="content"]').text().trim();
        if (title && link && link.startsWith('http')) {
            items.push({ title, snippet: snippet || title, url: link });
        }
    });
    return items;
}

/** Parse DuckDuckGo HTML/Lite search results. */
export function parseDuckDuckGoHtml(html: string, maxResults = 5): ISearchResultItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: ISearchResultItem[] = [];

    // html.duckduckgo.com/html/ markup
    $('.result').each((_i, elem) => {
        if (items.length >= maxResults) return false;
        const anchor = $(elem).find('a.result__a').first();
        const title = anchor.text().trim();
        const rawHref = anchor.attr('href') || '';
        const url = decodeDuckDuckGoUrl(rawHref) || (rawHref.startsWith('http') ? rawHref : '');
        const snippet = $(elem).find('.result__snippet').first().text().trim();
        if (title && url && !$(elem).hasClass('result--ad')) {
            items.push({ title, url, snippet: snippet || title });
        }
        return;
    });

    if (items.length > 0) return items;

    // lite.duckduckgo.com/lite/ fallback markup
    $('a.result-link').each((_i, elem) => {
        if (items.length >= maxResults) return false;
        const title = $(elem).text().trim();
        const rawHref = $(elem).attr('href') || '';
        const url = decodeDuckDuckGoUrl(rawHref) || (rawHref.startsWith('http') ? rawHref : '');
        if (title && url) {
            items.push({ title, url, snippet: title });
        }
        return;
    });

    return items;
}

/** Parse Bing Search HTML and filter out irrelevant portal/homepage links returned under bot walls. */
export function parseBingHtml(html: string, query: string, maxResults = 5): ISearchResultItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const tokens = query
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 3 && !STOP_WORDS.has(w));

    const items: ISearchResultItem[] = [];
    $('.b_algo').each((_i, elem) => {
        if (items.length >= maxResults) return false;
        const title = $(elem).find('h2 a').first().text().trim();
        const rawLink = $(elem).find('h2 a').first().attr('href') || '';
        const snippet = $(elem).find('.b_caption p, .b_algoDesc').first().text().trim();
        const realUrl = decodeBingUrl(rawLink);
        if (!title || !realUrl || !realUrl.startsWith('http')) return;

        // Filter out off-topic generic site cards when Bing serves canned homepage links
        if (tokens.length > 0) {
            const hay = `${title} ${snippet} ${realUrl}`.toLowerCase();
            const hasRelevantToken = tokens.some(t => hay.includes(t));
            if (!hasRelevantToken) return;
        }

        items.push({ title, snippet: snippet || title, url: realUrl });
        return;
    });
    return items;
}

/** Extract clean, relevant outbound article links from a fetched webpage for follow-up reading. */
export function extractKeyLinksFromHtml($: cheerio.CheerioAPI, baseUrl: string, maxLinks = 10): Array<{ text: string; url: string }> {
    const scope = $('article, main, [role="main"], .post-content, .entry-content, .article-body, #content');
    const anchors = scope.length > 0 ? scope.find('a[href]') : $('body a[href]');
    const seen = new Set<string>();
    const links: Array<{ text: string; url: string }> = [];

    anchors.each((_i, el) => {
        if (links.length >= maxLinks) return false;
        const href = String($(el).attr('href') || '').trim();
        const text = $(el).text().replace(/\s+/g, ' ').trim();
        if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) return;
        if (text.length < 18 || text.length > 160) return;
        if (/^(?:sign in|log in|subscribe|cookie|privacy|terms|skip to|advertisement|read more|view all)/i.test(text)) return;

        try {
            const abs = new URL(href, baseUrl).toString();
            if (!abs.startsWith('http')) return;
            if (abs === baseUrl || seen.has(abs)) return;
            seen.add(abs);
            links.push({ text, url: abs });
        } catch {}
        return;
    });

    return links;
}

/** Search the web across Google News RSS, Brave (with 429 cooldown), DuckDuckGo HTML, and filtered Bing. */
export async function searchWebMultiEngine(query: string): Promise<{ results: ISearchResultItem[]; provider: string }> {
    const newsFirst = isNewsLikeQuery(query);

    const tryGoogleNews = async (): Promise<ISearchResultItem[]> => {
        try {
            const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
            const res = await axios.get(rssUrl, { headers: DEFAULT_HEADERS, timeout: 8000 });
            return parseGoogleNewsRss(String(res.data || ''), 6);
        } catch (e: any) {
            console.log(chalk.yellow(`[Web]: Google News RSS failed (${e.message})`));
            return [];
        }
    };

    const tryBrave = async (): Promise<ISearchResultItem[]> => {
        if (Date.now() < braveCooldownUntil) return [];
        try {
            const braveUrl = `https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`;
            const res = await axios.get(braveUrl, { headers: DEFAULT_HEADERS, timeout: 8000 });
            return parseBraveHtml(String(res.data || ''), 5);
        } catch (e: any) {
            if (e?.response?.status === 429) {
                braveCooldownUntil = Date.now() + 60 * 1000;
            }
            console.log(chalk.yellow(`[Web]: Brave search failed (${e.message}), trying fallback...`));
            return [];
        }
    };

    const tryDuckDuckGo = async (): Promise<ISearchResultItem[]> => {
        try {
            const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
            const res = await axios.get(ddgUrl, { headers: DEFAULT_HEADERS, timeout: 9000 });
            return parseDuckDuckGoHtml(String(res.data || ''), 5);
        } catch (e: any) {
            console.log(chalk.yellow(`[Web]: DuckDuckGo search failed (${e.message}), trying next fallback...`));
            return [];
        }
    };

    const tryBing = async (): Promise<ISearchResultItem[]> => {
        try {
            const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
            const res = await axios.get(bingUrl, { headers: DEFAULT_HEADERS, timeout: 8000 });
            return parseBingHtml(String(res.data || ''), query, 5);
        } catch (e: any) {
            console.log(chalk.yellow(`[Web]: Bing fallback failed (${e.message})`));
            return [];
        }
    };

    const providers: Array<{ name: string; fn: () => Promise<ISearchResultItem[]> }> = newsFirst
        ? [
            { name: 'Google News RSS', fn: tryGoogleNews },
            { name: 'DuckDuckGo', fn: tryDuckDuckGo },
            { name: 'Brave', fn: tryBrave },
            { name: 'Bing', fn: tryBing }
        ]
        : [
            { name: 'Brave', fn: tryBrave },
            { name: 'DuckDuckGo', fn: tryDuckDuckGo },
            { name: 'Google News RSS', fn: tryGoogleNews },
            { name: 'Bing', fn: tryBing }
        ];

    for (const p of providers) {
        const results = await p.fn();
        if (results.length > 0) {
            console.log(chalk.green(`[Web]: ${p.name} returned ${results.length} results.`));
            return { results, provider: p.name };
        }
    }

    return { results: [], provider: 'none' };
}
