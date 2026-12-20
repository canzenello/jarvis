import axios from 'axios';

export interface IUserSpotifyPlaylist {
    id: string;
    name: string;
    tracksTotal?: number | undefined;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedLibrary: { items: IUserSpotifyPlaylist[]; fetchedAt: number } | null = null;

function levenshtein(a: string, b: string): number {
    const dp: number[][] = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) dp[i][0] = i;
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
        }
    }
    return dp[a.length][b.length];
}

export function clearUserPlaylistCache(): void {
    cachedLibrary = null;
}

export async function fetchUserSpotifyPlaylists(
    getUserToken: () => Promise<string | null>,
    forceRefresh = false
): Promise<{ items: IUserSpotifyPlaylist[]; needsScopeRelogin?: boolean; error?: string }> {
    if (!forceRefresh && cachedLibrary && (Date.now() - cachedLibrary.fetchedAt < CACHE_TTL_MS)) {
        return { items: cachedLibrary.items };
    }

    const token = await getUserToken();
    if (!token) {
        return { items: [], needsScopeRelogin: true };
    }

    const collected: IUserSpotifyPlaylist[] = [];
    let nextUrl: string | null = 'https://api.spotify.com/v1/me/playlists?limit=50';
    let pages = 0;

    try {
        while (nextUrl && pages < 4) {
            const res: any = await axios.get(nextUrl, {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const items = Array.isArray(res.data?.items) ? res.data.items : [];
            for (const p of items) {
                if (p?.id && p?.name) {
                    collected.push({
                        id: p.id,
                        name: p.name,
                        ...(typeof p.tracks?.total === 'number' ? { tracksTotal: p.tracks.total } : {})
                    });
                }
            }
            nextUrl = typeof res.data?.next === 'string' ? res.data.next : null;
            pages++;
        }

        cachedLibrary = { items: collected, fetchedAt: Date.now() };
        return { items: collected };
    } catch (e: any) {
        const status = e?.response?.status;
        if (status === 401 || status === 403) {
            cachedLibrary = null;
            return { items: [], needsScopeRelogin: true, error: `HTTP ${status}` };
        }
        return { items: [], error: e.message };
    }
}

export function normalizePlaylistQuery(rawQuery: string): string {
    return rawQuery
        .toLowerCase()
        .replace(/\b(?:open|launch|play|start|put\s+on|spotify|my|the|a|some|saved|favorite|playlists?|mix|from|library|on|random|shuffle)\b/gi, ' ')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:and|to|for)\s+/i, '')
        .trim();
}

export function findBestUserPlaylistMatch(
    rawQuery: string,
    playlists: IUserSpotifyPlaylist[],
    excludeId?: string
): IUserSpotifyPlaylist | null {
    if (!playlists || playlists.length === 0) return null;

    const cleaned = normalizePlaylistQuery(rawQuery);
    if (!cleaned) {
        const pool = excludeId ? playlists.filter(p => p.id !== excludeId) : playlists;
        const pickFrom = pool.length > 0 ? pool : playlists;
        return pickFrom[Math.floor(Math.random() * pickFrom.length)];
    }

    const queryWords = cleaned.split(/\s+/).filter(Boolean);
    let best: IUserSpotifyPlaylist | null = null;
    let bestScore = 0;

    for (const pl of playlists) {
        const plNorm = pl.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!plNorm) continue;

        let score = 0;
        if (plNorm === cleaned) {
            score = 100;
        } else if (plNorm.includes(cleaned) || cleaned.includes(plNorm)) {
            score = 85;
        } else {
            const plWords = plNorm.split(/\s+/).filter(Boolean);
            let matchedWords = 0;
            for (const qw of queryWords) {
                const qwPhon = qw.replace(/y/g, 'i');
                const hit = plWords.some(pw => {
                    if (pw === qw) return true;
                    if (qw.length >= 3 && (pw.includes(qw) || qw.includes(pw))) return true;
                    const pwPhon = pw.replace(/y/g, 'i');
                    if (pwPhon === qwPhon) return true;
                    const maxDist = qw.length <= 4 ? 1 : Math.floor(qw.length * 0.3);
                    return levenshtein(qw, pw) <= maxDist || levenshtein(qwPhon, pwPhon) <= maxDist;
                });
                if (hit) matchedWords++;
            }
            if (matchedWords > 0) {
                score = Math.round((matchedWords / queryWords.length) * 70);
            }
        }

        if (excludeId && pl.id === excludeId) score -= 20;
        if (score > bestScore) {
            bestScore = score;
            best = pl;
        }
    }

    return bestScore >= 45 ? best : null;
}

export async function getPlaylistTrackUrisViaApi(
    playlistId: string,
    getToken: () => Promise<string | null>
): Promise<string[]> {
    const token = await getToken();
    if (!token) return [];
    try {
        const res = await axios.get(`https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`, {
            params: { limit: 50, fields: 'items(track(uri))' },
            headers: { 'Authorization': `Bearer ${token}` },
            timeout: 8000
        });
        const items = Array.isArray(res.data?.items) ? res.data.items : [];
        return items.map((it: any) => it?.track?.uri).filter((u: any) => typeof u === 'string' && u.startsWith('spotify:track:'));
    } catch {
        return [];
    }
}
