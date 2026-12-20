import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { getActivePage } from './browserAutomation';
import {
    IGoogleCalendarAuthConfig,
    listGoogleCalendarEvents,
    createGoogleCalendarEvent,
    deleteGoogleCalendarEvent,
    isGoogleCalendarConnected
} from './googleCalendar';

export interface ICalendarEvent {
    id: string;
    title: string;
    startIso: string; // YYYY-MM-DDTHH:MM or YYYY-MM-DD
    notes?: string | undefined;
    createdAt: string;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const CALENDAR_FILE = path.join(BASE_DIR, 'jarvis_calendar.json');

export function loadCalendarEvents(): ICalendarEvent[] {
    try {
        if (!fs.existsSync(CALENDAR_FILE)) return [];
        const parsed = JSON.parse(fs.readFileSync(CALENDAR_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveCalendarEvents(events: ICalendarEvent[]): void {
    fs.writeFileSync(CALENDAR_FILE, JSON.stringify(events, null, 2), 'utf8');
}

function toLocalDatePrefix(d = new Date()): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function parseNaturalEventDateTime(whenRaw: string, now = new Date()): string {
    const raw = whenRaw.trim();
    const isoMatch = raw.match(/(\d{4}-\d{2}-\d{2})(?:[T\s]+(\d{1,2}:\d{2}))?/);
    if (isoMatch) {
        return isoMatch[2] ? `${isoMatch[1]}T${isoMatch[2].padStart(5, '0')}` : isoMatch[1];
    }

    const base = new Date(now);
    if (/\btomorrow\b/i.test(raw)) {
        base.setDate(base.getDate() + 1);
    }

    const timeMatch = raw.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
    if (timeMatch) {
        let h = parseInt(timeMatch[1], 10);
        const min = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
        const mer = timeMatch[3]?.toLowerCase();
        if (mer === 'pm' && h < 12) h += 12;
        if (mer === 'am' && h === 12) h = 0;
        if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
            return `${toLocalDatePrefix(base)}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
        }
    }
    return toLocalDatePrefix(base);
}

export function addCalendarEvent(title: string, when: string, notes?: string): { event: ICalendarEvent; reply: string } {
    const cleanTitle = title.trim();
    if (!cleanTitle) throw new Error('Event title cannot be empty.');
    const startIso = parseNaturalEventDateTime(when || 'today');
    const events = loadCalendarEvents();
    const event: ICalendarEvent = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: cleanTitle,
        startIso,
        ...(notes ? { notes } : {}),
        createdAt: new Date().toISOString()
    };
    events.push(event);
    saveCalendarEvents(events);
    return { event, reply: `Added calendar event "${cleanTitle}" for ${startIso.replace('T', ' at ')}, Sir.` };
}

function parseIcsDateTimeParts(rawDtLine: string): { date: string; time: string; utcDate?: Date } | null {
    const m = rawDtLine.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(?:\d{2})?(Z)?)?/i);
    if (!m) return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (!m[4]) {
        return { date: `${m[1]}-${m[2]}-${m[3]}`, time: 'All day' };
    }
    const hour = parseInt(m[4], 10);
    const min = parseInt(m[5], 10);
    if (m[6]?.toUpperCase() === 'Z') {
        const local = new Date(Date.UTC(year, month - 1, day, hour, min, 0));
        return {
            date: toLocalDatePrefix(local),
            time: `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`,
            utcDate: local
        };
    }
    return {
        date: `${m[1]}-${m[2]}-${m[3]}`,
        time: `${m[4]}:${m[5]}`
    };
}

const ICS_WEEKDAY_MAP: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

export function expandIcsEventsForDates(icsText: string, targetDates: string[]): Array<{ date: string; title: string; time: string }> {
    const targetSet = new Set(targetDates);
    const results: Array<{ date: string; title: string; time: string }> = [];
    const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
    const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);

    for (const block of blocks) {
        const dtMatch = block.match(/DTSTART[^:]*:([^\r\n]+)/i);
        const sumMatch = block.match(/SUMMARY:([^\r\n]+)/i);
        if (!dtMatch || !sumMatch) continue;

        const parsedStart = parseIcsDateTimeParts(dtMatch[1].trim());
        if (!parsedStart) continue;
        const title = sumMatch[1].replace(/\\,/g, ',').replace(/\\n/g, ' ').trim();
        const rruleMatch = block.match(/RRULE:([^\r\n]+)/i);

        if (!rruleMatch) {
            if (targetSet.has(parsedStart.date)) {
                results.push({ date: parsedStart.date, title, time: parsedStart.time });
            }
            continue;
        }

        const ruleParts = Object.fromEntries(
            rruleMatch[1].split(';').map(kv => {
                const [k, v] = kv.split('=');
                return [String(k || '').toUpperCase(), String(v || '').toUpperCase()];
            })
        );
        const freq = ruleParts.FREQ;
        const interval = Math.max(1, parseInt(ruleParts.INTERVAL || '1', 10) || 1);
        const countLimit = ruleParts.COUNT ? Math.max(1, parseInt(ruleParts.COUNT, 10) || 1) : 365;
        const untilParsed = ruleParts.UNTIL ? parseIcsDateTimeParts(ruleParts.UNTIL) : null;
        const untilDate = untilParsed ? untilParsed.date : '9999-12-31';
        const byDays = ruleParts.BYDAY
            ? ruleParts.BYDAY.split(',').map(d => ICS_WEEKDAY_MAP[d.slice(-2)]).filter(n => n !== undefined)
            : [];

        const [sy, sm, sd] = parsedStart.date.split('-').map(Number);
        const startDateObj = new Date(sy, sm - 1, sd);
        const sortedTargets = [...targetDates].sort();
        const maxTarget = sortedTargets[sortedTargets.length - 1] || parsedStart.date;

        let occurrences = 0;
        const cursor = new Date(startDateObj);
        for (let guard = 0; guard < 1500; guard++) {
            const curPrefix = toLocalDatePrefix(cursor);
            if (curPrefix > maxTarget || curPrefix > untilDate || occurrences >= countLimit) break;

            let matchesRule = false;
            const daysDiff = Math.round((cursor.getTime() - startDateObj.getTime()) / 86400000);
            if (freq === 'DAILY') {
                matchesRule = daysDiff >= 0 && daysDiff % interval === 0;
            } else if (freq === 'WEEKLY') {
                const weeksDiff = Math.floor(daysDiff / 7);
                if (weeksDiff >= 0 && weeksDiff % interval === 0) {
                    matchesRule = byDays.length > 0 ? byDays.includes(cursor.getDay()) : cursor.getDay() === startDateObj.getDay();
                }
            } else if (freq === 'MONTHLY') {
                const monthsDiff = (cursor.getFullYear() - startDateObj.getFullYear()) * 12 + (cursor.getMonth() - startDateObj.getMonth());
                matchesRule = monthsDiff >= 0 && monthsDiff % interval === 0 && cursor.getDate() === startDateObj.getDate();
            } else if (freq === 'YEARLY') {
                const yearsDiff = cursor.getFullYear() - startDateObj.getFullYear();
                matchesRule = yearsDiff >= 0 && yearsDiff % interval === 0 && cursor.getMonth() === startDateObj.getMonth() && cursor.getDate() === startDateObj.getDate();
            }

            if (matchesRule) {
                occurrences++;
                if (targetSet.has(curPrefix)) {
                    results.push({ date: curPrefix, title, time: parsedStart.time });
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }
    }
    return results;
}

function parseIcsForDate(icsText: string, dateCompact: string): Array<{ title: string; time: string }> {
    const dashed = `${dateCompact.slice(0, 4)}-${dateCompact.slice(4, 6)}-${dateCompact.slice(6, 8)}`;
    return expandIcsEventsForDates(icsText, [dashed]).map(({ title, time }) => ({ title, time }));
}

export function exportLocalCalendarAsIcs(): string {
    const events = loadCalendarEvents();
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//JARVIS Assistant//Local Calendar//EN'
    ];
    for (const ev of events) {
        const dtClean = ev.startIso.replace(/[-:]/g, '');
        const isDateOnly = !ev.startIso.includes('T');
        const dtProp = isDateOnly ? `DTSTART;VALUE=DATE:${dtClean}` : `DTSTART:${dtClean}00`;
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${ev.id}@jarvis.local`);
        lines.push(dtProp);
        lines.push(`SUMMARY:${ev.title.replace(/\r?\n/g, ' ')}`);
        if (ev.notes) lines.push(`DESCRIPTION:${ev.notes.replace(/\r?\n/g, '\\n')}`);
        lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
}

export async function addCalendarEventWithSync(
    title: string,
    when: string,
    notes?: string,
    googleCfg?: IGoogleCalendarAuthConfig
): Promise<{ reply: string; syncedGoogle: boolean }> {
    const cleanTitle = title.trim();
    if (!cleanTitle) throw new Error('Event title cannot be empty.');
    const startIso = parseNaturalEventDateTime(when || 'today');

    if (googleCfg?.clientId && googleCfg?.clientSecret && isGoogleCalendarConnected()) {
        try {
            const created = await createGoogleCalendarEvent(googleCfg, cleanTitle, startIso, notes);
            if (created) {
                return { reply: created.reply, syncedGoogle: true };
            }
        } catch {}
    }

    const local = addCalendarEvent(cleanTitle, when, notes);
    return { reply: local.reply, syncedGoogle: false };
}

export async function getTodaysCalendarSummary(icsUrl?: string, googleCfg?: IGoogleCalendarAuthConfig): Promise<string> {
    const todayPrefix = toLocalDatePrefix();
    const compactToday = todayPrefix.replace(/-/g, '');
    const localToday = loadCalendarEvents()
        .filter(e => e.startIso.startsWith(todayPrefix))
        .map(e => ({
            title: e.title,
            time: e.startIso.includes('T') ? e.startIso.split('T')[1] : 'All day'
        }));

    let remoteToday: Array<{ title: string; time: string }> = [];
    if (icsUrl && /^https?:\/\//i.test(icsUrl.trim())) {
        try {
            const res = await axios.get(icsUrl.trim(), { timeout: 6000 });
            if (typeof res.data === 'string') {
                remoteToday = parseIcsForDate(res.data, compactToday);
            }
        } catch {}
    }

    let googleToday: Array<{ title: string; time: string }> = [];
    if (googleCfg?.clientId && googleCfg?.clientSecret && isGoogleCalendarConnected()) {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const gEvents = await listGoogleCalendarEvents(googleCfg, start.toISOString(), end.toISOString());
        googleToday = gEvents.filter(e => e.date === todayPrefix).map(e => ({ title: e.title, time: e.time }));
    }

    const combined = [...localToday, ...googleToday, ...remoteToday];
    if (combined.length === 0) return 'No calendar events scheduled for today, Sir.';
    combined.sort((a, b) => a.time.localeCompare(b.time));
    return `Today's schedule (${combined.length}):\n` + combined.map((e, i) => `${i + 1}. ${e.time} — ${e.title}`).join('\n');
}

export async function listCalendarEventsStructured(
    days = 7,
    icsUrl?: string,
    now = new Date(),
    googleCfg?: IGoogleCalendarAuthConfig
): Promise<Array<{ id?: string; date: string; time: string; title: string; source: 'local' | 'ics' | 'google' }>> {
    const dayCount = Math.max(1, Math.min(days, 30));
    const datePrefixes: string[] = [];
    for (let i = 0; i < dayCount; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() + i);
        datePrefixes.push(toLocalDatePrefix(d));
    }
    const prefixSet = new Set(datePrefixes);
    const results: Array<{ id?: string; date: string; time: string; title: string; source: 'local' | 'ics' | 'google' }> = [];

    for (const ev of loadCalendarEvents()) {
        const datePart = ev.startIso.slice(0, 10);
        if (prefixSet.has(datePart)) {
            results.push({
                id: ev.id,
                date: datePart,
                time: ev.startIso.includes('T') ? ev.startIso.split('T')[1].slice(0, 5) : 'All day',
                title: ev.title,
                source: 'local'
            });
        }
    }

    if (googleCfg?.clientId && googleCfg?.clientSecret && isGoogleCalendarConnected()) {
        const start = new Date(now);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start.getTime() + dayCount * 24 * 60 * 60 * 1000);
        const gEvents = await listGoogleCalendarEvents(googleCfg, start.toISOString(), end.toISOString());
        for (const ge of gEvents) {
            if (prefixSet.has(ge.date)) {
                results.push(ge);
            }
        }
    }

    if (icsUrl && /^https?:\/\//i.test(icsUrl.trim())) {
        try {
            const res = await axios.get(icsUrl.trim(), { timeout: 6000 });
            if (typeof res.data === 'string') {
                for (const item of expandIcsEventsForDates(res.data, datePrefixes)) {
                    results.push({ date: item.date, time: item.time, title: item.title, source: 'ics' });
                }
            }
        } catch {}
    }

    results.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
    return results;
}

export async function getUpcomingCalendarSummary(
    days = 7,
    icsUrl?: string,
    googleCfg?: IGoogleCalendarAuthConfig
): Promise<string> {
    const events = await listCalendarEventsStructured(days, icsUrl, new Date(), googleCfg);
    if (events.length === 0) {
        return `No calendar events scheduled in the next ${days} day(s), Sir.`;
    }
    return `Upcoming schedule (next ${days} days, ${events.length} events):\n` +
        events.map((e, i) => `${i + 1}. ${e.date} ${e.time} — ${e.title}${e.source === 'google' ? ' [Google]' : ''}`).join('\n');
}

export function deleteCalendarEvent(target: string): string {
    const clean = target.trim().toLowerCase();
    const events = loadCalendarEvents();
    if (events.length === 0) return 'Your local calendar has no events to delete, Sir.';

    if (clean === 'all') {
        saveCalendarEvents([]);
        return 'Cleared all local calendar events, Sir.';
    }

    const idxNum = Number(clean);
    let removed: ICalendarEvent | undefined;
    let remaining: ICalendarEvent[];

    if (Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= events.length) {
        removed = events[idxNum - 1];
        remaining = events.filter((_, i) => i !== idxNum - 1);
    } else {
        remaining = events.filter(ev => {
            const match = ev.id.toLowerCase() === clean || ev.title.toLowerCase().includes(clean);
            if (match && !removed) removed = ev;
            return !match;
        });
    }

    if (!removed) return `Couldn't find a local calendar event matching "${target}", Sir.`;
    saveCalendarEvents(remaining);
    return `Deleted calendar event "${removed.title}" (${removed.startIso}), Sir.`;
}

export async function deleteCalendarEventWithSync(
    target: string,
    googleCfg?: IGoogleCalendarAuthConfig
): Promise<string> {
    const localResult = deleteCalendarEvent(target);
    if (!localResult.startsWith("Couldn't find") && !localResult.includes('has no events')) {
        return localResult;
    }
    if (googleCfg?.clientId && googleCfg?.clientSecret && isGoogleCalendarConnected()) {
        try {
            const gDeleted = await deleteGoogleCalendarEvent(googleCfg, target);
            if (gDeleted) return gDeleted;
        } catch {}
    }
    return localResult;
}

const alertedCalendarKeys = new Set<string>();

export async function popUpcomingCalendarAlerts(
    leadMinutes = 10,
    icsUrl?: string,
    nowMs = Date.now(),
    googleCfg?: IGoogleCalendarAuthConfig
): Promise<Array<{ title: string; startTime: string; minutesAway: number }>> {
    const now = new Date(nowMs);
    const todayPrefix = toLocalDatePrefix(now);
    const compactToday = todayPrefix.replace(/-/g, '');
    const candidates: Array<{ key: string; title: string; hhmm: string }> = [];

    for (const ev of loadCalendarEvents()) {
        if (ev.startIso.startsWith(todayPrefix) && ev.startIso.includes('T')) {
            const hhmm = ev.startIso.split('T')[1].slice(0, 5);
            candidates.push({ key: `${todayPrefix}|${ev.id}`, title: ev.title, hhmm });
        }
    }

    if (googleCfg?.clientId && googleCfg?.clientSecret && isGoogleCalendarConnected()) {
        const start = new Date(nowMs);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const gEvents = await listGoogleCalendarEvents(googleCfg, start.toISOString(), end.toISOString());
        for (const ge of gEvents) {
            if (ge.date === todayPrefix && /^\d{2}:\d{2}$/.test(ge.time)) {
                candidates.push({ key: `${todayPrefix}|gcal|${ge.id}`, title: ge.title, hhmm: ge.time });
            }
        }
    }

    if (icsUrl && /^https?:\/\//i.test(icsUrl.trim())) {
        try {
            const res = await axios.get(icsUrl.trim(), { timeout: 5000 });
            if (typeof res.data === 'string') {
                for (const item of parseIcsForDate(res.data, compactToday)) {
                    if (/^\d{2}:\d{2}$/.test(item.time)) {
                        candidates.push({ key: `${todayPrefix}|ics|${item.time}|${item.title}`, title: item.title, hhmm: item.time });
                    }
                }
            }
        } catch {}
    }

    const alerts: Array<{ title: string; startTime: string; minutesAway: number }> = [];
    for (const c of candidates) {
        if (alertedCalendarKeys.has(c.key)) continue;
        const [h, m] = c.hhmm.split(':').map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
        const eventDate = new Date(now);
        eventDate.setHours(h, m, 0, 0);
        const diffMin = Math.round((eventDate.getTime() - nowMs) / 60000);
        if (diffMin >= 0 && diffMin <= leadMinutes) {
            alertedCalendarKeys.add(c.key);
            alerts.push({ title: c.title, startTime: c.hhmm, minutesAway: diffMin });
        }
    }
    return alerts;
}

export async function youtubePlay(query: string): Promise<string> {
    const clean = query.trim();
    if (!clean) return 'Please tell me what video or song to play on YouTube, Sir.';

    const page = await getActivePage(true);
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });

    const firstVideo = page.locator('ytd-video-renderer a#video-title').first();
    await firstVideo.waitFor({ state: 'visible', timeout: 10000 });
    const title = (await firstVideo.getAttribute('title').catch(() => '')) || (await firstVideo.innerText().catch(() => clean));
    await firstVideo.click();
    await page.waitForTimeout(1000);
    await page.bringToFront().catch(() => {});
    return `Opened and started playing "${title.trim()}" on YouTube, Sir.`;
}

export async function youtubeControl(action: 'play_pause' | 'skip_ad' | 'mute' | 'fullscreen' | 'next'): Promise<string> {
    const page = await getActivePage(false);
    if (action === 'skip_ad') {
        const skipBtn = page.locator('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern').first();
        if (await skipBtn.count() > 0 && await skipBtn.isVisible().catch(() => false)) {
            await skipBtn.click();
            return 'Skipped the YouTube ad, Sir.';
        }
        return 'No skippable YouTube ad is visible right now, Sir.';
    }
    const keyMap: Record<string, { key: string; label: string }> = {
        play_pause: { key: 'k', label: 'Toggled YouTube play/pause' },
        mute: { key: 'm', label: 'Toggled YouTube mute' },
        fullscreen: { key: 'f', label: 'Toggled YouTube fullscreen' },
        next: { key: 'Shift+N', label: 'Skipped to next YouTube video' }
    };
    const entry = keyMap[action];
    if (!entry) return `Unknown YouTube action: ${action}`;
    await page.keyboard.press(entry.key);
    return `${entry.label}, Sir.`;
}

export function parseTimedTextXml(xml: string): string {
    const lines: string[] = [];
    const regex = /<text\b[^>]*start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(xml)) !== null) {
        const secs = Math.floor(parseFloat(match[1]) || 0);
        const mm = String(Math.floor(secs / 60)).padStart(2, '0');
        const ss = String(secs % 60).padStart(2, '0');
        const raw = match[2]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&#39;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/\s+/g, ' ')
            .trim();
        if (raw) lines.push(`[${mm}:${ss}] ${raw}`);
    }
    return lines.join('\n');
}

export async function youtubeSummarize(): Promise<string> {
    const page = await getActivePage(false);
    const url = page.url();
    if (!url.includes('youtube.com')) {
        return `The active browser tab is not YouTube (${url}), Sir.`;
    }
    const info = await page.evaluate(() => {
        const g = globalThis as any;
        const doc = g.document;
        const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
        const title = clean(doc.querySelector('h1.ytd-watch-metadata')?.innerText || doc.title || '');
        const channel = clean(doc.querySelector('#channel-name a')?.innerText || '');
        const desc = clean(doc.querySelector('#description-inline-expander')?.innerText || '').slice(0, 1200);
        const captions = clean(doc.querySelector('.ytp-caption-window-container')?.innerText || '');

        let captionTrackUrl = '';
        try {
            const tracks = g.ytInitialPlayerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
            if (Array.isArray(tracks) && tracks.length > 0) {
                const en = tracks.find((t: any) => /^en/i.test(String(t.languageCode || '')));
                captionTrackUrl = String((en || tracks[0]).baseUrl || '');
            }
        } catch {}

        if (!captionTrackUrl) {
            const html = doc.documentElement?.innerHTML || '';
            const m = html.match(/"captionTracks":\s*(\[[\s\S]*?\])/);
            if (m) {
                try {
                    const parsed = JSON.parse(m[1]);
                    const en = parsed.find((t: any) => /^en/i.test(String(t.languageCode || '')));
                    captionTrackUrl = String((en || parsed[0])?.baseUrl || '');
                } catch {}
            }
        }

        return { title, channel, desc, captions, captionTrackUrl };
    });

    let fullTranscript = '';
    if (info.captionTrackUrl) {
        try {
            const capRes = await axios.get(info.captionTrackUrl, { timeout: 6000 });
            if (typeof capRes.data === 'string') {
                fullTranscript = parseTimedTextXml(capRes.data);
            }
        } catch {}
    }

    // Fallback: open YouTube's transcript panel via Playwright if timedtext URL wasn't available
    if (!fullTranscript) {
        try {
            const expandMore = page.locator('#description-inline-expander #expand, tp-yt-paper-button#expand').first();
            if (await expandMore.isVisible().catch(() => false)) {
                await expandMore.click().catch(() => {});
                await page.waitForTimeout(400);
            }
            const showTranscriptBtn = page.getByRole('button', { name: /show transcript/i }).first();
            if (await showTranscriptBtn.isVisible().catch(() => false)) {
                await showTranscriptBtn.click().catch(() => {});
                await page.waitForTimeout(1000);
                const segments = await page.evaluate(() => {
                    const doc = (globalThis as any).document;
                    const rows = Array.from(doc.querySelectorAll('ytd-transcript-segment-renderer'));
                    return rows.map((r: any) => {
                        const ts = (r.querySelector('.segment-timestamp')?.innerText || '').trim();
                        const txt = (r.querySelector('.segment-text')?.innerText || '').replace(/\s+/g, ' ').trim();
                        return txt ? (ts ? `[${ts}] ${txt}` : txt) : '';
                    }).filter(Boolean).join('\n');
                });
                if (segments) fullTranscript = segments;
            }
        } catch {}
    }

    const transcriptBlock = fullTranscript
        ? `\n\nFull Transcript:\n${fullTranscript.slice(0, 6000)}${fullTranscript.length > 6000 ? '\n...[transcript truncated]' : ''}`
        : (info.captions ? `\n\nVisible Captions: ${info.captions}` : '\n\n(No transcript or captions available for this video)');

    return `YouTube Video: "${info.title}"${info.channel ? ` by ${info.channel}` : ''}\nURL: ${url}\n\nDescription:\n${info.desc || '(None visible)'}${transcriptBlock}`;
}
