import * as path from 'path';
import * as fs from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import * as cheerio from 'cheerio';
import chalk from 'chalk';
import {
    fetchUserSpotifyPlaylists,
    findBestUserPlaylistMatch,
    getPlaylistTrackUrisViaApi,
    normalizePlaylistQuery
} from './spotifyPlaylists';
import {
    IActionMemoryEntry,
    loadUserProfile,
    saveUserProfile,
    addSuggestedSongsToProfile
} from './memoryStore';
import { IOpenWindow } from './uiAutomation';

const execPromise = promisify(exec);

export interface ISpotifyUserAuth {
    refresh_token: string;
}

export interface ILastPlayedPlaylist {
    id: string;
    name: string;
    genre: string;
    firstTrackTitle?: string | undefined;
    timestamp: number;
}

export interface ISpotifyControllerDeps {
    port: number;
    authFilePath: string;
    loadConfig: () => { spotify_client_id?: string | undefined; spotify_client_secret?: string | undefined };
    loadAppPaths: () => Record<string, string>;
    isRestrictedWindowsAppsPath: (filePath: string) => boolean;
    safeJsonParse: (raw: string) => any;
    getOpenWindows: () => Promise<IOpenWindow[]>;
    focusWindow: (windowTitle?: string, processName?: string) => Promise<{ focused: boolean; title?: string }>;
    tryClickViaOcr: (
        description: string,
        resolvedWindow: IOpenWindow | null,
        windows: IOpenWindow[],
        elementKey: string,
        isShortLabel: boolean
    ) => Promise<string | null>;
    getActionMemories: () => IActionMemoryEntry[];
}

export function toSpotifyUriComponent(text: string): string {
    return encodeURIComponent(text).replace(/'/g, '%27');
}

export function createSpotifyController(deps: ISpotifyControllerDeps) {
    let spotifyAccessToken: string | null = null;
    let spotifyTokenExpiresAt = 0;
    let spotifyUserAccessToken: string | null = null;
    let spotifyUserTokenExpiresAt = 0;
    let cachedSpotifyUserId: string | null = null;
    let likedCollectionContextSupported: boolean | null = null;
    let lastSpotifyQuery = '';
    let lastPlayedPlaylist: ILastPlayedPlaylist | null = null;

    function loadSpotifyUserAuth(): ISpotifyUserAuth | null {
        try {
            if (!fs.existsSync(deps.authFilePath)) return null;
            const data = fs.readFileSync(deps.authFilePath, 'utf8');
            const parsed = deps.safeJsonParse(data);
            return parsed?.refresh_token ? parsed : null;
        } catch {
            return null;
        }
    }

    function saveSpotifyUserAuth(auth: ISpotifyUserAuth): void {
        fs.writeFileSync(deps.authFilePath, JSON.stringify(auth, null, 2), 'utf8');
    }

    function isSpotifyUserConnected(): boolean {
        return Boolean(loadSpotifyUserAuth()?.refresh_token);
    }

    function getSpotifyRedirectUri(): string {
        return `http://127.0.0.1:${deps.port}/spotify/callback`;
    }

    async function getSpotifyUserAccessToken(): Promise<string | null> {
        const config = deps.loadConfig();
        const clientId = config.spotify_client_id;
        const clientSecret = config.spotify_client_secret;
        if (!clientId || !clientSecret) return null;

        if (spotifyUserAccessToken && Date.now() < spotifyUserTokenExpiresAt) return spotifyUserAccessToken;

        const auth = loadSpotifyUserAuth();
        if (!auth?.refresh_token) return null;

        try {
            const response = await axios.post(
                'https://accounts.spotify.com/api/token',
                `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refresh_token)}`,
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Authorization': 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
                    },
                    timeout: 8000
                }
            );
            spotifyUserAccessToken = response.data.access_token;
            spotifyUserTokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
            if (response.data.refresh_token) {
                saveSpotifyUserAuth({ refresh_token: response.data.refresh_token });
            }
            return spotifyUserAccessToken;
        } catch {
            return null;
        }
    }

    async function getSpotifyAccessToken(): Promise<string | null> {
        const config = deps.loadConfig();
        const clientId = config.spotify_client_id;
        const clientSecret = config.spotify_client_secret;
        if (!clientId || !clientSecret) return null;

        if (spotifyAccessToken && Date.now() < spotifyTokenExpiresAt) return spotifyAccessToken;

        try {
            const response = await axios.post(
                'https://accounts.spotify.com/api/token',
                'grant_type=client_credentials',
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Authorization': 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
                    },
                    timeout: 8000
                }
            );
            spotifyAccessToken = response.data.access_token;
            spotifyTokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
            return spotifyAccessToken;
        } catch {
            return null;
        }
    }

    async function searchSpotifyApi(
        query: string,
        type: 'track' | 'artist' | 'playlist',
        options?: { pickRandom?: boolean | undefined; excludeId?: string | undefined }
    ): Promise<{ id: string; name?: string | undefined; artist?: string | undefined } | null> {
        const token = await getSpotifyAccessToken();
        if (!token) return null;
        try {
            const response = await axios.get('https://api.spotify.com/v1/search', {
                params: { q: query, type, limit: type === 'playlist' || options?.pickRandom ? 10 : 5 },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });

            if (type === 'playlist') {
                let items = (response.data?.playlists?.items || []).filter((p: any) => p && p.id);
                if (options?.excludeId) {
                    const filtered = items.filter((p: any) => p.id !== options.excludeId);
                    if (filtered.length > 0) items = filtered;
                }
                if (items.length > 0) {
                    const randomChoice = items[Math.floor(Math.random() * Math.min(items.length, 5))];
                    return { id: randomChoice.id, name: randomChoice.name };
                }
                return null;
            }

            const items = (type === 'track' ? response.data?.tracks?.items : response.data?.artists?.items) || [];
            if (items.length > 0) {
                const picked = options?.pickRandom
                    ? items[Math.floor(Math.random() * items.length)]
                    : items[0];
                const artist = type === 'track'
                    ? (picked.artists || []).map((a: any) => a.name).filter(Boolean).join(', ')
                    : undefined;
                return { id: picked.id, name: picked.name, artist: artist || undefined };
            }
            return null;
        } catch {
            return null;
        }
    }

    async function getPlaylistTracksViaEmbed(playlistId: string): Promise<Array<{ id: string; title?: string | undefined }>> {
        try {
            const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
            const res = await axios.get(embedUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
                timeout: 8000
            });
            const $ = cheerio.load(res.data);
            const script = $('#__NEXT_DATA__').html();
            if (script) {
                const data = JSON.parse(script);
                const trackList = data?.props?.pageProps?.state?.data?.entity?.trackList || [];
                return trackList.map((t: any) => ({
                    id: (t.uri || '').replace('spotify:track:', ''),
                    title: t.title ? `${t.title} by ${t.subtitle}` : undefined
                })).filter((t: any) => Boolean(t.id));
            }
        } catch {
            // Embed fallback is best-effort only.
        }
        return [];
    }

    async function searchSpotifyTracks(
        query: string,
        limit = 10
    ): Promise<Array<{ id: string; uri: string; name: string; artist?: string | undefined }>> {
        const token = (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken());
        if (!token) return [];
        try {
            const response = await axios.get('https://api.spotify.com/v1/search', {
                params: { q: query, type: 'track', limit },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const items = response.data?.tracks?.items || [];
            return items
                .filter((t: any) => t && t.id)
                .map((t: any) => {
                    const artist = (t.artists || []).map((a: any) => a.name).filter(Boolean).join(', ');
                    return {
                        id: t.id,
                        uri: `spotify:track:${t.id}`,
                        name: t.name || query,
                        ...(artist ? { artist } : {})
                    };
                });
        } catch {
            return [];
        }
    }

    async function getArtistTopTrackIds(artistId: string): Promise<string[]> {
        const token = (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken());
        if (!token) return [];
        try {
            const response = await axios.get(`https://api.spotify.com/v1/artists/${artistId}/top-tracks`, {
                params: { market: 'US' },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const tracks = response.data?.tracks || [];
            return tracks.map((t: any) => t?.id).filter(Boolean);
        } catch {
            return [];
        }
    }

    async function findSpotifyViaDdg(kind: 'track' | 'playlist' | 'artist', query: string, pickRandom: boolean): Promise<string | null> {
        try {
            const response = await axios.get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/${kind} ${query}`)}`, {
                headers: { 'User-Agent': 'Mozilla/5.0' },
                timeout: 10000
            });
            const $ = cheerio.load(response.data);
            const matches: string[] = [];
            const re = new RegExp(`open\\.spotify\\.com\\/${kind}\\/([A-Za-z0-9]+)`, 'i');
            $('.result__a').each((_, element) => {
                const href = $(element).attr('href') || '';
                const match = href.match(re);
                if (match && !matches.includes(match[1])) matches.push(match[1]);
            });
            if (matches.length === 0) return null;
            return pickRandom ? matches[Math.floor(Math.random() * matches.length)] : matches[0];
        } catch {
            return null;
        }
    }

    async function getSpotifyExecutablePath(): Promise<string> {
        const appPaths = deps.loadAppPaths();
        const cached = appPaths['spotify'];
        if (cached && cached.toLowerCase().endsWith('.exe') && !deps.isRestrictedWindowsAppsPath(cached) && fs.existsSync(cached)) {
            return cached;
        }

        const candidates = [
            path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'Spotify.exe'),
            path.join(process.env.APPDATA || '', 'Spotify', 'Spotify.exe'),
            path.join(process.env.LOCALAPPDATA || '', 'Spotify', 'Spotify.exe'),
            path.join(process.env.PROGRAMFILES || '', 'Spotify', 'Spotify.exe'),
            path.join(process.env['PROGRAMFILES(X86)'] || '', 'Spotify', 'Spotify.exe')
        ];
        for (const candidate of candidates) {
            if (candidate && fs.existsSync(candidate)) {
                return candidate;
            }
        }
        return '';
    }

    async function launchSpotifyUri(uri: string): Promise<void> {
        const exePath = await getSpotifyExecutablePath();
        console.log(chalk.cyan(`[Spotify]: Launching URI: ${uri}`));
        try {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Stop-Process -Name Spotify -Force -ErrorAction SilentlyContinue"`, { windowsHide: true });
        } catch {
            // Spotify may not be running.
        }
        await new Promise(r => setTimeout(r, 1200));

        if (exePath) {
            try {
                console.log(chalk.cyan(`[Spotify]: Relaunching via exe: ${exePath} --uri=${uri}`));
                await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '${exePath.replace(/'/g, "''")}' -ArgumentList '--uri=${uri.replace(/'/g, "''")}'"`, { windowsHide: true });
                return;
            } catch {
                console.log(chalk.yellow(`[Spotify]: Exe launch failed, falling back to protocol handler.`));
            }
        }
        console.log(chalk.cyan(`[Spotify]: Relaunching via protocol handler: ${uri}`));
        await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${uri.replace(/'/g, "''")}'"`, { windowsHide: true });
    }

    async function getSpotifyDeviceId(): Promise<string | null> {
        const token = await getSpotifyUserAccessToken();
        if (!token) return null;
        try {
            const res = await axios.get('https://api.spotify.com/v1/me/player/devices', {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const devices = res.data?.devices || [];
            if (devices.length === 0) return null;
            const active = devices.find((d: any) => d.is_active);
            return (active || devices[0]).id;
        } catch (e: any) {
            console.error(chalk.red(`[Spotify]: Device lookup failed (${e.response?.status || ''}): ${e.message}`));
            return null;
        }
    }

    async function ensureSpotifyOpenForPlayback(focusIfRunning = false): Promise<void> {
        const windows = await deps.getOpenWindows();
        const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify');
        if (spotifyWin) {
            if (focusIfRunning || spotifyWin.minimized) {
                await deps.focusWindow(undefined, 'Spotify');
            }
            return;
        }

        try {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process 'spotify:'"`, { windowsHide: true });
        } catch {
            const exePath = await getSpotifyExecutablePath();
            if (exePath) {
                await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "Start-Process '${exePath.replace(/'/g, "''")}'"`, { windowsHide: true });
            }
        }

        const token = await getSpotifyUserAccessToken();
        if (!token) {
            await new Promise(r => setTimeout(r, 1500));
            return;
        }
        for (let i = 0; i < 10; i++) {
            await new Promise(r => setTimeout(r, 600));
            const deviceId = await getSpotifyDeviceId();
            if (deviceId) break;
        }
    }

    async function verifySpotifyPlayback(expected: { context_uri?: string | undefined; uris?: string[] | undefined }, token: string): Promise<boolean> {
        try {
            const res = await axios.get('https://api.spotify.com/v1/me/player/currently-playing', {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            if (!res.data || res.data.is_playing === false) return false;
            if (expected.context_uri) {
                if (res.data.context?.uri === expected.context_uri) return true;
                if (expected.context_uri.includes(':collection')) {
                    if (typeof res.data.context?.uri === 'string' && res.data.context.uri.includes('collection')) {
                        return true;
                    }
                    const trackId = res.data.item?.id;
                    if (trackId) {
                        try {
                            const containsRes = await axios.get('https://api.spotify.com/v1/me/tracks/contains', {
                                params: { ids: trackId },
                                headers: { 'Authorization': `Bearer ${token}` },
                                timeout: 5000
                            });
                            if (Array.isArray(containsRes.data) && containsRes.data[0] === true) {
                                return true;
                            }
                        } catch {
                            // Ignore track check failure and fall through.
                        }
                    }
                }
                if (expected.context_uri.startsWith('spotify:artist:')) {
                    const artists = res.data.item?.artists || [];
                    if (artists.some((a: any) => a?.uri === expected.context_uri)) return true;
                }
                return false;
            }
            if (expected.uris && expected.uris.length > 0) {
                return expected.uris.includes(res.data.item?.uri);
            }
            return true;
        } catch {
            return false;
        }
    }

    async function playViaSpotifyWebApi(payload: { context_uri?: string | undefined; uris?: string[] | undefined; offset?: { position: number } | undefined }): Promise<boolean> {
        const token = await getSpotifyUserAccessToken();
        if (!token) return false;

        const deviceId = await getSpotifyDeviceId();
        if (!deviceId) return false;

        const attemptPlay = async () => {
            await axios.put(
                `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`,
                payload,
                { headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, timeout: 8000 }
            );
        };

        try {
            await attemptPlay();
        } catch (e: any) {
            console.error(chalk.red(`[Spotify Web API]: play call failed (${e.response?.status || ''}): ${e.message}`));
            return false;
        }

        await new Promise(r => setTimeout(r, 1200));
        let verified = await verifySpotifyPlayback(payload, token);

        if (!verified) {
            console.log(chalk.yellow(`[Spotify Web API]: Playback not verified on first attempt, retrying once...`));
            try {
                await attemptPlay();
                await new Promise(r => setTimeout(r, 1200));
                verified = await verifySpotifyPlayback(payload, token);
            } catch {
                verified = false;
            }
        }

        if (verified) {
            console.log(chalk.cyan(`[Spotify Web API]: Playback verified (device ${deviceId})`));
        } else {
            console.error(chalk.red(`[Spotify Web API]: Playback could not be verified after retry — reporting failure instead of a false success.`));
        }
        return verified;
    }

    async function getSpotifyUserId(token: string): Promise<string | null> {
        if (cachedSpotifyUserId) return cachedSpotifyUserId;
        try {
            const res = await axios.get('https://api.spotify.com/v1/me', {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            cachedSpotifyUserId = res.data?.id || null;
            return cachedSpotifyUserId;
        } catch {
            return null;
        }
    }

    async function playLikedSongsPlaylist(): Promise<string> {
        const token = await getSpotifyUserAccessToken();
        if (!token) {
            return `I need you to connect your Spotify account first, Sir. Please open http://127.0.0.1:${deps.port}/spotify/login in your browser and log in once — after that I'll be able to play your Liked Songs.`;
        }

        const deviceId = await getSpotifyDeviceId();
        if (!deviceId) {
            await launchSpotifyUri('spotify:collection:tracks');
            return "I couldn't find an active Spotify device to control directly, Sir, so I've opened your Liked Songs in Spotify — if this keeps happening, please log in again at http://127.0.0.1:" + deps.port + "/spotify/login.";
        }

        if (likedCollectionContextSupported !== false) {
            const userId = await getSpotifyUserId(token);
            if (userId) {
                const played = await playViaSpotifyWebApi({ context_uri: `spotify:user:${userId}:collection` });
                if (played) {
                    likedCollectionContextSupported = true;
                    lastSpotifyQuery = 'liked songs';
                    return "Now playing through your Liked Songs playlist, Sir.";
                }
                likedCollectionContextSupported = false;
                console.log(chalk.yellow(`[Spotify]: Liked Songs collection context unverified — using real track queue.`));
            }
        }

        try {
            const allUris: string[] = [];
            let total = 0;
            let offset = 0;
            const maxTracks = 500;

            while (offset < maxTracks) {
                const tracksRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
                    params: { limit: 50, offset },
                    headers: { 'Authorization': `Bearer ${token}` },
                    timeout: 8000
                });
                total = tracksRes.data?.total || 0;
                const items = tracksRes.data?.items || [];
                if (items.length === 0) break;
                for (const item of items) {
                    if (item?.track?.uri) allUris.push(item.track.uri);
                }
                offset += items.length;
                if (offset >= total) break;
            }

            if (allUris.length === 0) return "Your Liked Songs library appears to be empty, Sir.";

            let played = await playViaSpotifyWebApi({ uris: allUris.slice(0, 200) });
            if (!played && allUris.length > 50) {
                played = await playViaSpotifyWebApi({ uris: allUris.slice(0, 50) });
            }
            lastSpotifyQuery = 'liked songs';
            if (played) {
                const countLabel = allUris.length >= total ? `your full Liked Songs playlist (${allUris.length} songs)` : `${Math.min(allUris.length, 200)} of your ${total} Liked Songs`;
                return `Now playing ${countLabel}, Sir.`;
            }
            return `I sent the command to play your Liked Songs, Sir, but I couldn't confirm playback actually started — please check Spotify.`;
        } catch (e: any) {
            return `I couldn't play your Liked Songs, Sir: ${e.message}`;
        }
    }

    async function playRandomLikedSong(): Promise<string> {
        const token = await getSpotifyUserAccessToken();
        if (!token) {
            return `I need you to connect your Spotify account first, Sir. Please open http://127.0.0.1:${deps.port}/spotify/login in your browser and log in once — after that I'll be able to play from your Liked Songs.`;
        }

        try {
            const countRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
                params: { limit: 1 },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const total = countRes.data?.total || 0;
            if (total === 0) {
                return "Your Liked Songs library appears to be empty, Sir.";
            }

            const offset = Math.floor(Math.random() * total);
            const trackRes = await axios.get('https://api.spotify.com/v1/me/tracks', {
                params: { limit: 1, offset },
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const track = trackRes.data?.items?.[0]?.track;
            if (!track?.id) {
                return "I couldn't pull a track from your Liked Songs, Sir. Please try again.";
            }

            const artistNames = (track.artists || []).map((a: any) => a.name).join(', ');
            const titleFound = artistNames ? `${track.name} by ${artistNames}` : track.name;
            lastSpotifyQuery = titleFound;

            const playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${track.id}`] });
            if (!playedDirectly) {
                await launchSpotifyUri(`spotify:track:${track.id}`);
            }
            const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
            return `I found "${titleFound}" in your Liked Songs and started playback, Sir.${confidenceHint}`;
        } catch (e: any) {
            return `I couldn't reach your Liked Songs, Sir: ${e.message}`;
        }
    }

    async function executeSpotifyControl(args: any): Promise<string> {
        const action = String(args.action || '').toLowerCase();
        const keyMap: Record<string, { code: number; label: string }> = {
            next: { code: 176, label: 'Skipped to the next track' },
            previous: { code: 177, label: 'Went back to the previous track' },
            play_pause: { code: 179, label: 'Toggled playback' },
            play: { code: 179, label: 'Started Spotify playback' },
            pause: { code: 179, label: 'Paused Spotify playback' },
            resume: { code: 179, label: 'Resumed Spotify playback' }
        };
        const entry = keyMap[action];
        if (!entry) return `Unknown playback action: ${action}`;
        try {
            await execPromise(`powershell -NoProfile -WindowStyle Hidden -Command "(New-Object -ComObject WScript.Shell).SendKeys([char]${entry.code})"`, { windowsHide: true });
            return `${entry.label}, Sir.`;
        } catch (e: any) {
            return `I couldn't send that playback command, Sir: ${e.message}`;
        }
    }

    async function getCurrentlyPlayingTrack(): Promise<{ title: string; artist?: string | undefined; uri?: string | undefined } | null> {
        const token = await getSpotifyUserAccessToken();
        if (!token) return null;
        try {
            const res = await axios.get('https://api.spotify.com/v1/me/player/currently-playing', {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            const item = res.data?.item;
            if (!item?.id) return null;
            const artist = (item.artists || []).map((a: any) => a.name).filter(Boolean).join(', ');
            return {
                title: item.name,
                artist: artist || undefined,
                uri: item.uri || `spotify:track:${item.id}`
            };
        } catch {
            return null;
        }
    }

    async function resolveTrackByQuery(
        query: string,
        pickRandom = false
    ): Promise<{ id: string; uri: string; title: string; artist?: string | undefined; label: string } | null> {
        const trackRes = await searchSpotifyApi(query, 'track', { pickRandom });
        if (trackRes?.id) {
            const title = trackRes.name || query;
            const label = trackRes.artist ? `${title} by ${trackRes.artist}` : title;
            return {
                id: trackRes.id,
                uri: `spotify:track:${trackRes.id}`,
                title,
                ...(trackRes.artist ? { artist: trackRes.artist } : {}),
                label
            };
        }
        const fallbackId = await findSpotifyViaDdg('track', query, true);
        if (fallbackId) {
            return { id: fallbackId, uri: `spotify:track:${fallbackId}`, title: query, label: query };
        }
        return null;
    }

    async function playTrackQueue(
        songsToPlay: string[],
        options: { shuffle?: boolean | undefined; openApp?: boolean | undefined; saveSuggested?: boolean | undefined } = {}
    ): Promise<string> {
        const uniqueQueries = songsToPlay.map(s => s.trim()).filter(Boolean);
        if (uniqueQueries.length === 0) return 'Please tell me which songs you want me to play, Sir.';

        await ensureSpotifyOpenForPlayback(Boolean(options.openApp));

        const resolved: Array<{ id: string; uri: string; title: string; artist?: string | undefined; label: string }> = [];
        for (const q of uniqueQueries) {
            const track = await resolveTrackByQuery(q);
            if (track) resolved.push(track);
        }

        if (resolved.length === 0) {
            const fallbackQuery = uniqueQueries[0];
            await launchSpotifyUri(`spotify:search:${toSpotifyUriComponent(fallbackQuery)}`);
            return `I opened Spotify and searched for "${fallbackQuery}", Sir.`;
        }

        if (options.saveSuggested) {
            addSuggestedSongsToProfile(resolved.map(t => ({ title: t.title, artist: t.artist, uri: t.uri })));
        }

        const queue = options.shuffle ? [...resolved].sort(() => Math.random() - 0.5) : resolved;
        const uris = queue.map(t => t.uri);
        lastSpotifyQuery = queue[0].label;

        const playedDirectly = await playViaSpotifyWebApi({ uris });
        if (!playedDirectly) {
            await launchSpotifyUri(uris[0]);
        }
        const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
        const preview = queue.slice(0, 3).map(t => `"${t.label}"`).join(', ') + (queue.length > 3 ? ` (+${queue.length - 3} more)` : '');
        return `Opened Spotify and queued ${queue.length} song${queue.length > 1 ? 's' : ''}: ${preview}, Sir.${confidenceHint}`;
    }

    async function playSuggestedSongs(options: { shuffle?: boolean | undefined; openApp?: boolean | undefined } = {}): Promise<string> {
        const profile = loadUserProfile();
        const saved = profile.suggested_songs || [];

        if (saved.length === 0) {
            const memories = deps.getActionMemories();
            const memorySongs = memories
                .filter(m => (m.toolName === 'spotify_play' || /song|music/i.test(String(m.args?.topic || '') + ' ' + m.outcome)) && typeof m.args?.query === 'string')
                .map(m => String(m.args.query))
                .filter(q => !/\brandom\b/i.test(q));
            if (memorySongs.length > 0) {
                return await playTrackQueue(memorySongs, { shuffle: options.shuffle, openApp: options.openApp });
            }
            return `You haven't saved any suggested songs yet, Sir. Say something like "save songs: Changes by 2Pac, Lose Yourself" or "open spotify and play <song>" and I'll remember and play them for you!`;
        }

        await ensureSpotifyOpenForPlayback(Boolean(options.openApp));

        const ordered = options.shuffle ? [...saved].sort(() => Math.random() - 0.5) : [...saved];
        const uris: string[] = [];
        const labels: string[] = [];
        let profileUpdated = false;

        for (const entry of ordered) {
            if (entry.uri) {
                uris.push(entry.uri);
                labels.push(entry.artist ? `${entry.title} by ${entry.artist}` : entry.title);
            } else {
                const lookup = entry.artist ? `${entry.title} ${entry.artist}` : entry.title;
                const resolved = await resolveTrackByQuery(lookup);
                if (resolved) {
                    entry.uri = resolved.uri;
                    entry.title = resolved.title;
                    if (resolved.artist) entry.artist = resolved.artist;
                    profileUpdated = true;
                    uris.push(resolved.uri);
                    labels.push(resolved.label);
                }
            }
        }

        if (profileUpdated) {
            profile.updatedAt = new Date().toISOString();
            saveUserProfile(profile);
        }

        if (uris.length === 0) {
            return `I found your suggested songs list, Sir, but couldn't resolve any playable tracks on Spotify right now.`;
        }

        lastSpotifyQuery = labels[0];
        const playedDirectly = await playViaSpotifyWebApi({ uris });
        if (!playedDirectly) {
            await launchSpotifyUri(uris[0]);
        }
        const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;
        const preview = labels.slice(0, 3).map(l => `"${l}"`).join(', ') + (labels.length > 3 ? ` (+${labels.length - 3} more)` : '');
        return `Playing your suggested songs (${uris.length}): ${preview}, Sir.${confidenceHint}`;
    }

    async function executeSpotifyPlay(args: any): Promise<string> {
        const requestedQuery = String(args.query || '').trim();
        const openApp = Boolean(args.open_app);
        const wantsShuffle = /\b(random|shuffle)\b/i.test(requestedQuery);

        if (args.use_suggested || /\b(?:songs?\s+i\s+suggested|my\s+suggested\s+songs?|suggested\s+songs?|songs?\s+i\s+told\s+you)\b/i.test(requestedQuery)) {
            return await playSuggestedSongs({ shuffle: wantsShuffle, openApp: true });
        }

        if (Array.isArray(args.songs) && args.songs.length > 0) {
            return await playTrackQueue(args.songs.map(String), {
                shuffle: wantsShuffle,
                openApp: true,
                saveSuggested: Boolean(args.save_suggested)
            });
        }

        if (/\bliked songs?\b/i.test(requestedQuery)) {
            await ensureSpotifyOpenForPlayback(openApp);
            const wantsSingleSong = /\b(?:a|one|single|random)\s+(?:song|track)\b/i.test(requestedQuery)
                && !/\bplaylist\b/i.test(requestedQuery);
            return wantsSingleSong ? await playRandomLikedSong() : await playLikedSongsPlaylist();
        }

        const wantsRandom = /\brandom\b/i.test(requestedQuery);
        const isDifferentPlaylist = /\b(?:different|another|switch|change|something else|new|other)\s*(?:playlist|music|songs?)?\s*$/i.test(requestedQuery);
        const wantsSingleRandomSong = wantsRandom
            && /\b(?:song|track)\b/i.test(requestedQuery)
            && !/\b(?:playlist|songs|tracks|music)\b/i.test(requestedQuery);

        let query = requestedQuery;
        if (wantsRandom || isDifferentPlaylist) {
            const genreHint = requestedQuery
                .replace(/\b(?:open|spotify|and|random|play|me|a|some|something|different|another|switch|change|new|other|playlist|music|songs?|tracks?|one)\b/gi, '')
                .trim().toLowerCase();

            const codingGenres = [
                'coding music playlist', 'vibe coding playlist', 'programming beats',
                'coding lofi', 'deep focus coding', 'hacker music playlist'
            ];
            const chillGenres = [
                'chill lofi beats', 'lofi hip hop beats', 'ambient study music',
                'jazzhop beats', 'chillhop essentials'
            ];
            const energyGenres = [
                'synthwave chill', 'cyberpunk electronic', 'chill house summer',
                'electronic focus beats', 'retrowave driving'
            ];
            const varietyGenres = [
                'hip hop hits', '90s rap classics', 'top pop hits', 'indie rock mix',
                'r&b soul vibes', 'classic rock hits', '2000s throwback hits',
                'jazz classics', 'acoustic chill', 'edm party hits'
            ];

            let pool: string[];
            if (/coding|programming|code|dev|hacker/i.test(genreHint)) {
                pool = codingGenres;
            } else if (/chill|lofi|lo-fi|relax|study|ambient/i.test(genreHint)) {
                pool = chillGenres;
            } else if (/synth|cyber|electro|energy|house/i.test(genreHint)) {
                pool = energyGenres;
            } else if (genreHint.length >= 2) {
                pool = [`${genreHint} hits`, `${genreHint} mix`, `${genreHint} playlist`];
            } else {
                pool = [...varietyGenres, ...codingGenres, ...chillGenres, ...energyGenres];
            }

            const available = pool.filter(g => !lastPlayedPlaylist || g.toLowerCase() !== (lastPlayedPlaylist.genre || '').toLowerCase());
            query = available[Math.floor(Math.random() * available.length)] || pool[0];
            console.log(chalk.cyan(`[Spotify]: Random genre selected: "${query}" (from hint: "${genreHint || 'any'}")`));
        } else if (/^(the song|that song|the track|that track|it|this song)$/i.test(requestedQuery)) {
            query = lastSpotifyQuery;
        }

        if (!query) return 'Please provide a song, artist, or playlist to play.';
        lastSpotifyQuery = query;

        const isPlaylistQuery = !wantsSingleRandomSong && (
            wantsRandom || isDifferentPlaylist || args.type === 'playlist' ||
            /\b(?:lofi|lo-fi|chill|beats|playlist|mix|radio|instrumental|ambient|study|sleep|workout|gym|party|jazz|classical|edm|synthwave|pop hits|rock hits|coding|vibe|programming|hacker)\b/i.test(query) ||
            /\b(?:music|songs|vibes|tunes)\b/i.test(query)
        );

        const isArtistQuery = args.type === 'artist' && !isPlaylistQuery;

        try {
            await ensureSpotifyOpenForPlayback(openApp);

            let uri = '';
            let titleFound = '';
            let isSavedFavorite = false;
            let playedDirectly = false;

            if (isPlaylistQuery) {
                console.log(chalk.cyan(`[Spotify]: Searching for playlist for '${query}'...`));
                const profile = loadUserProfile();
                const favPlaylists = (profile.favorite_playlists || []).map(f => ({ id: f.id, name: f.name, genre: f.genre }));

                let selectedPlaylistId = '';
                let selectedPlaylistName = '';
                const wantsMyLibrary = /\b(my|saved|favorite|personal|library)\b/i.test(requestedQuery);

                if (wantsMyLibrary && favPlaylists.length > 0) {
                    const favMatch = findBestUserPlaylistMatch(requestedQuery, favPlaylists, lastPlayedPlaylist?.id);
                    if (favMatch) {
                        selectedPlaylistId = favMatch.id;
                        selectedPlaylistName = favMatch.name;
                        isSavedFavorite = true;
                        console.log(chalk.cyan(`[Spotify]: Matched saved favorite playlist: "${favMatch.name}"`));
                    }
                }

                if (!selectedPlaylistId) {
                    const lib = await fetchUserSpotifyPlaylists(() => getSpotifyUserAccessToken());
                    if (lib.items.length > 0) {
                        const libMatch = findBestUserPlaylistMatch(requestedQuery, lib.items, lastPlayedPlaylist?.id);
                        if (libMatch) {
                            selectedPlaylistId = libMatch.id;
                            selectedPlaylistName = libMatch.name;
                            isSavedFavorite = true;
                            console.log(chalk.cyan(`[Spotify]: Matched user Spotify library playlist: "${libMatch.name}" (${libMatch.id})`));
                        }
                    } else if (wantsMyLibrary && lib.needsScopeRelogin) {
                        const specificName = normalizePlaylistQuery(requestedQuery);
                        if (specificName) {
                            const windows = await deps.getOpenWindows();
                            const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify' && !w.minimized) || null;
                            if (spotifyWin) {
                                const ocrClicked = await deps.tryClickViaOcr(specificName, spotifyWin, windows, `spotify_${specificName}`, false);
                                if (ocrClicked) {
                                    return `${ocrClicked} (To control your private playlists without clicking, say "connect spotify" once to grant playlist-read access.)`;
                                }
                            }
                        }
                        return `I need playlist-read permission on your Spotify account first, Sir. Say "connect spotify" or open http://127.0.0.1:${deps.port}/spotify/login in your browser once, and I'll be able to play any playlist in your library.`;
                    }
                }

                if (!selectedPlaylistId) {
                    const playlistRes = await searchSpotifyApi(query, 'playlist', { excludeId: lastPlayedPlaylist?.id });
                    if (playlistRes && playlistRes.id) {
                        selectedPlaylistId = playlistRes.id;
                        selectedPlaylistName = playlistRes.name || `${query} playlist`;
                    } else {
                        const fallbackId = await findSpotifyViaDdg('playlist', query, true);
                        if (fallbackId) {
                            selectedPlaylistId = fallbackId;
                            selectedPlaylistName = `${query} playlist`;
                        }
                    }
                }

                if (!selectedPlaylistId) {
                    const specificName = normalizePlaylistQuery(requestedQuery);
                    if (specificName) {
                        const windows = await deps.getOpenWindows();
                        const spotifyWin = windows.find(w => w.process.toLowerCase() === 'spotify' && !w.minimized) || null;
                        if (spotifyWin) {
                            const ocrClicked = await deps.tryClickViaOcr(specificName, spotifyWin, windows, `spotify_${specificName}`, false);
                            if (ocrClicked) return ocrClicked;
                        }
                    }
                }

                if (selectedPlaylistId) {
                    titleFound = selectedPlaylistName;
                    lastPlayedPlaylist = {
                        id: selectedPlaylistId,
                        name: selectedPlaylistName,
                        genre: query,
                        timestamp: Date.now()
                    };

                    playedDirectly = await playViaSpotifyWebApi({
                        context_uri: `spotify:playlist:${selectedPlaylistId}`,
                        offset: { position: 0 }
                    });

                    if (!playedDirectly) {
                        let uris = await getPlaylistTrackUrisViaApi(
                            selectedPlaylistId,
                            async () => (await getSpotifyUserAccessToken()) || (await getSpotifyAccessToken())
                        );
                        if (uris.length === 0) {
                            const tracks = await getPlaylistTracksViaEmbed(selectedPlaylistId);
                            console.log(chalk.cyan(`[Spotify]: Extracted ${tracks.length} tracks from playlist embed`));
                            uris = tracks.map(t => `spotify:track:${t.id}`);
                            if (tracks[0]?.title) {
                                lastPlayedPlaylist.firstTrackTitle = ` (starting with "${tracks[0].title}")`;
                            }
                        }
                        if (uris.length > 0) {
                            playedDirectly = await playViaSpotifyWebApi({ uris });
                            if (!playedDirectly) uri = uris[0];
                        } else {
                            uri = `spotify:playlist:${selectedPlaylistId}`;
                        }
                    }
                } else {
                    const trackRes = await searchSpotifyApi(`${query} beats`, 'track', { pickRandom: wantsRandom });
                    if (trackRes?.id) {
                        titleFound = trackRes.artist ? `${trackRes.name} by ${trackRes.artist}` : (trackRes.name || query);
                        playedDirectly = await playViaSpotifyWebApi({ uris: [`spotify:track:${trackRes.id}`] });
                        if (!playedDirectly) uri = `spotify:track:${trackRes.id}`;
                    } else {
                        uri = `spotify:search:${toSpotifyUriComponent(query)}`;
                    }
                }
            } else if (isArtistQuery) {
                console.log(chalk.cyan(`[Spotify]: Searching for artist '${query}'...`));
                const artistRes = await searchSpotifyApi(query, 'artist');
                const artistId = artistRes?.id || await findSpotifyViaDdg('artist', query, false);
                const artistName = artistRes?.name || query;
                if (artistId) {
                    titleFound = artistName;
                    playedDirectly = await playViaSpotifyWebApi({ context_uri: `spotify:artist:${artistId}` });

                    if (!playedDirectly) {
                        const topIds = await getArtistTopTrackIds(artistId);
                        let artistUris = topIds.map(id => `spotify:track:${id}`);
                        if (artistUris.length === 0) {
                            const searchedTracks = await searchSpotifyTracks(`artist:"${artistName}"`, 10);
                            const fallbackTracks = searchedTracks.length > 0 ? searchedTracks : await searchSpotifyTracks(artistName, 10);
                            artistUris = fallbackTracks.map(t => t.uri);
                        }
                        if (artistUris.length > 0) {
                            playedDirectly = await playViaSpotifyWebApi({ uris: artistUris });
                            if (!playedDirectly) uri = artistUris[0];
                        } else {
                            uri = `spotify:artist:${artistId}`;
                        }
                    }
                } else {
                    const tracks = await searchSpotifyTracks(query, 10);
                    if (tracks.length > 0) {
                        titleFound = tracks[0].artist ? `${tracks[0].name} by ${tracks[0].artist}` : tracks[0].name;
                        const uris = tracks.map(t => t.uri);
                        playedDirectly = await playViaSpotifyWebApi({ uris });
                        if (!playedDirectly) uri = uris[0];
                    } else {
                        uri = `spotify:search:${toSpotifyUriComponent(query)}`;
                    }
                }
            } else {
                console.log(chalk.cyan(`[Spotify]: Searching for track '${query}'...`));
                const resolved = await resolveTrackByQuery(query, wantsRandom);
                if (resolved) {
                    titleFound = resolved.label;
                    if (args.save_suggested) {
                        addSuggestedSongsToProfile([{ title: resolved.title, artist: resolved.artist, uri: resolved.uri }]);
                    }
                    playedDirectly = await playViaSpotifyWebApi({ uris: [resolved.uri] });
                    if (!playedDirectly) uri = resolved.uri;
                } else {
                    uri = `spotify:search:${toSpotifyUriComponent(query)}`;
                }
            }

            if (!playedDirectly) {
                await launchSpotifyUri(uri);
            }

            const confidenceHint = playedDirectly ? '' : ` I've sent the switch command, but please check it actually took — say "wrong" if it didn't.`;

            if (titleFound) {
                if (isPlaylistQuery) {
                    const favHint = isSavedFavorite ? ` from your favorites` : `. (Say "remember this playlist" if you love it!)`;
                    return `I found and started playing the playlist "${titleFound}"${favHint}, Sir.${confidenceHint}`;
                }
                return `I found "${titleFound}" on Spotify and started playback, Sir.${confidenceHint}`;
            }
            return `I opened Spotify and searched for "${query}", Sir.${confidenceHint}`;
        } catch (e: any) {
            console.error(chalk.red(`[Spotify] error: ${e.message}`));
            return `I couldn't reach Spotify, Sir. Please make sure it's installed and try again.`;
        }
    }

    function getLastSpotifyQuery(): string {
        return lastSpotifyQuery;
    }

    function getLastPlayedPlaylist(): ILastPlayedPlaylist | null {
        return lastPlayedPlaylist;
    }

    function hasRecentSpotifyActivity(): boolean {
        return Boolean(lastPlayedPlaylist && (Date.now() - lastPlayedPlaylist.timestamp < 5 * 60 * 1000));
    }

    function setUserAccessToken(accessToken: string, expiresInSec: number): void {
        spotifyUserAccessToken = accessToken;
        spotifyUserTokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
    }

    return {
        loadSpotifyUserAuth,
        saveSpotifyUserAuth,
        isSpotifyUserConnected,
        setUserAccessToken,
        getSpotifyRedirectUri,
        getSpotifyUserAccessToken,
        getSpotifyAccessToken,
        getCurrentlyPlayingTrack,
        resolveTrackByQuery,
        playLikedSongsPlaylist,
        playRandomLikedSong,
        playSuggestedSongs,
        playTrackQueue,
        executeSpotifyControl,
        executeSpotifyPlay,
        getLastSpotifyQuery,
        getLastPlayedPlaylist,
        hasRecentSpotifyActivity
    };
}
