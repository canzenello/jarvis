import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';

export interface IGoogleCalendarAuthConfig {
    clientId?: string | undefined;
    clientSecret?: string | undefined;
    calendarId?: string | undefined;
}

export interface IGoogleCalendarEventItem {
    id: string;
    date: string;
    time: string;
    title: string;
    source: 'google';
}

interface IStoredGoogleAuth {
    refresh_token: string;
    access_token?: string | undefined;
    expires_at?: number | undefined;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const GOOGLE_AUTH_FILE = path.join(BASE_DIR, 'jarvis_google_auth.json');

let cachedAccessToken: string | null = null;
let cachedExpiresAt = 0;

function loadGoogleAuth(): IStoredGoogleAuth | null {
    try {
        if (!fs.existsSync(GOOGLE_AUTH_FILE)) return null;
        const parsed = JSON.parse(fs.readFileSync(GOOGLE_AUTH_FILE, 'utf8'));
        return parsed && typeof parsed.refresh_token === 'string' ? parsed as IStoredGoogleAuth : null;
    } catch {
        return null;
    }
}

function saveGoogleAuth(auth: IStoredGoogleAuth): void {
    fs.writeFileSync(GOOGLE_AUTH_FILE, JSON.stringify(auth, null, 2), 'utf8');
}

export function isGoogleCalendarConnected(): boolean {
    return Boolean(loadGoogleAuth()?.refresh_token);
}

export function disconnectGoogleCalendar(): void {
    cachedAccessToken = null;
    cachedExpiresAt = 0;
    try {
        if (fs.existsSync(GOOGLE_AUTH_FILE)) fs.unlinkSync(GOOGLE_AUTH_FILE);
    } catch {}
}

export function getGoogleAuthUrl(clientId: string, redirectUri: string): string {
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'https://www.googleapis.com/auth/calendar',
        access_type: 'offline',
        prompt: 'consent'
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(
    code: string,
    clientId: string,
    clientSecret: string,
    redirectUri: string
): Promise<void> {
    const body = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
    });
    const res = await axios.post('https://oauth2.googleapis.com/token', body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 8000
    });
    const existing = loadGoogleAuth();
    const refreshToken = res.data?.refresh_token || existing?.refresh_token;
    if (!refreshToken) {
        throw new Error('Google did not return a refresh_token. Try revoking prior app access or keeping prompt=consent.');
    }
    const expiresIn = Number(res.data?.expires_in) || 3600;
    cachedAccessToken = String(res.data.access_token || '');
    cachedExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;
    saveGoogleAuth({
        refresh_token: refreshToken,
        access_token: cachedAccessToken,
        expires_at: cachedExpiresAt
    });
}

export async function getValidGoogleAccessToken(clientId?: string, clientSecret?: string): Promise<string | null> {
    if (!clientId || !clientSecret) return null;
    if (cachedAccessToken && Date.now() < cachedExpiresAt) return cachedAccessToken;

    const stored = loadGoogleAuth();
    if (!stored?.refresh_token) return null;
    if (stored.access_token && stored.expires_at && Date.now() < stored.expires_at) {
        cachedAccessToken = stored.access_token;
        cachedExpiresAt = stored.expires_at;
        return cachedAccessToken;
    }

    try {
        const body = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: stored.refresh_token,
            grant_type: 'refresh_token'
        });
        const res = await axios.post('https://oauth2.googleapis.com/token', body.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 8000
        });
        const expiresIn = Number(res.data?.expires_in) || 3600;
        cachedAccessToken = String(res.data.access_token || '');
        cachedExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;
        saveGoogleAuth({
            refresh_token: stored.refresh_token,
            access_token: cachedAccessToken,
            expires_at: cachedExpiresAt
        });
        return cachedAccessToken;
    } catch {
        return null;
    }
}

export function parseGoogleEventStart(ev: any): { date: string; time: string } | null {
    const dt = ev?.start?.dateTime;
    const dOnly = ev?.start?.date;
    if (typeof dt === 'string' && dt) {
        const d = new Date(dt);
        if (Number.isNaN(d.getTime())) return null;
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return { date: `${y}-${m}-${day}`, time: `${hh}:${mm}` };
    }
    if (typeof dOnly === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dOnly)) {
        return { date: dOnly, time: 'All day' };
    }
    return null;
}

export async function listGoogleCalendarEvents(
    cfg: IGoogleCalendarAuthConfig,
    timeMinIso: string,
    timeMaxIso: string
): Promise<IGoogleCalendarEventItem[]> {
    const token = await getValidGoogleAccessToken(cfg.clientId, cfg.clientSecret);
    if (!token) return [];
    const calId = encodeURIComponent(cfg.calendarId || 'primary');
    try {
        const res = await axios.get(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`, {
            params: {
                timeMin: timeMinIso,
                timeMax: timeMaxIso,
                singleEvents: true,
                orderBy: 'startTime',
                maxResults: 50
            },
            headers: { Authorization: `Bearer ${token}` },
            timeout: 8000
        });
        const items = Array.isArray(res.data?.items) ? res.data.items : [];
        const out: IGoogleCalendarEventItem[] = [];
        for (const ev of items) {
            if (ev?.status === 'cancelled' || !ev?.id) continue;
            const parsed = parseGoogleEventStart(ev);
            if (!parsed) continue;
            out.push({
                id: String(ev.id),
                date: parsed.date,
                time: parsed.time,
                title: String(ev.summary || '(Untitled)'),
                source: 'google'
            });
        }
        return out;
    } catch {
        return [];
    }
}

export async function createGoogleCalendarEvent(
    cfg: IGoogleCalendarAuthConfig,
    title: string,
    startIso: string,
    notes?: string
): Promise<{ id: string; htmlLink?: string; reply: string } | null> {
    const token = await getValidGoogleAccessToken(cfg.clientId, cfg.clientSecret);
    if (!token) return null;
    const calId = encodeURIComponent(cfg.calendarId || 'primary');
    const isTimed = startIso.includes('T');

    let payload: any;
    if (isTimed) {
        const startDate = new Date(startIso);
        const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        payload = {
            summary: title,
            ...(notes ? { description: notes } : {}),
            start: { dateTime: startDate.toISOString(), timeZone: tz },
            end: { dateTime: endDate.toISOString(), timeZone: tz }
        };
    } else {
        const startDate = new Date(`${startIso}T00:00:00`);
        const nextDay = new Date(startDate.getTime() + 24 * 60 * 60 * 1000);
        const endStr = `${nextDay.getFullYear()}-${String(nextDay.getMonth() + 1).padStart(2, '0')}-${String(nextDay.getDate()).padStart(2, '0')}`;
        payload = {
            summary: title,
            ...(notes ? { description: notes } : {}),
            start: { date: startIso },
            end: { date: endStr }
        };
    }

    const res = await axios.post(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`, payload, {
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        timeout: 8000
    });
    return {
        id: String(res.data?.id || ''),
        ...(res.data?.htmlLink ? { htmlLink: String(res.data.htmlLink) } : {}),
        reply: `Added "${title}" to your Google Calendar for ${startIso.replace('T', ' at ')}, Sir.`
    };
}

export async function deleteGoogleCalendarEvent(
    cfg: IGoogleCalendarAuthConfig,
    target: string
): Promise<string | null> {
    const token = await getValidGoogleAccessToken(cfg.clientId, cfg.clientSecret);
    if (!token) return null;
    const calId = encodeURIComponent(cfg.calendarId || 'primary');
    const clean = target.trim();
    if (!clean) return null;

    // Try direct event ID first if it doesn't contain spaces
    if (!/\s/.test(clean) && clean.length >= 6) {
        try {
            await axios.delete(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(clean)}`, {
                headers: { Authorization: `Bearer ${token}` },
                timeout: 8000
            });
            return `Deleted Google Calendar event (${clean}), Sir.`;
        } catch {}
    }

    const now = new Date();
    const future = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
    const events = await listGoogleCalendarEvents(cfg, now.toISOString(), future.toISOString());
    const hit = events.find(e => e.id === clean || e.title.toLowerCase().includes(clean.toLowerCase()));
    if (!hit) return null;

    await axios.delete(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(hit.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 8000
    });
    return `Deleted Google Calendar event "${hit.title}" (${hit.date} ${hit.time}), Sir.`;
}
