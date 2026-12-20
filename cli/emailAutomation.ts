import * as fs from 'fs';
import * as path from 'path';
import * as cheerio from 'cheerio';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { extractDocumentBufferText } from './systemAndFiles';

export interface IEmailAccountConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password?: string | undefined;
    smtpHost?: string | undefined;
    smtpPort?: number | undefined;
    smtpSecure?: boolean | undefined;
}

export interface IEmailConfigMap {
    email?: IEmailAccountConfig | undefined;
    emails?: Record<string, IEmailAccountConfig> | undefined;
}

export interface ISummarizedEmail {
    index: number;
    uid: number;
    account: string;
    mailbox: string;
    subject: string;
    from: string;
    fromAddress: string;
    date: string;
    messageId?: string | undefined;
}

export interface IReadEmailDetail extends ISummarizedEmail {
    text: string;
}

export interface IContactEntry {
    name: string;
    email: string;
    notes?: string | undefined;
}

export interface IDraftEmailPayload {
    account?: string | undefined;
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string | undefined;
    references?: string | undefined;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const CONTACTS_FILE = path.join(BASE_DIR, 'jarvis_contacts.json');

let lastEmailList: ISummarizedEmail[] = [];
let lastReadEmail: IReadEmailDetail | null = null;

function safeParseJson<T>(raw: string, fallback: T): T {
    try {
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

export function loadContacts(): IContactEntry[] {
    try {
        if (!fs.existsSync(CONTACTS_FILE)) return [];
        const data = fs.readFileSync(CONTACTS_FILE, 'utf8');
        const parsed = safeParseJson<IContactEntry[]>(data, []);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveContact(name: string, email: string, notes?: string): IContactEntry {
    const contacts = loadContacts();
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const existing = contacts.find(c => c.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
        existing.email = cleanEmail;
        if (notes !== undefined) existing.notes = notes;
    } else {
        contacts.push({
            name: cleanName,
            email: cleanEmail,
            ...(notes ? { notes } : {})
        });
    }
    fs.writeFileSync(CONTACTS_FILE, JSON.stringify(contacts, null, 2), 'utf8');
    return { name: cleanName, email: cleanEmail, ...(notes ? { notes } : {}) };
}

export function resolveEmailRecipient(recipientOrName: string): string {
    const raw = recipientOrName.trim();
    if (!raw) return '';
    if (raw.includes('@')) return raw;

    const contacts = loadContacts();
    const exact = contacts.find(c => c.name.toLowerCase() === raw.toLowerCase());
    if (exact) return exact.email;
    const partial = contacts.find(c => c.name.toLowerCase().includes(raw.toLowerCase()));
    return partial ? partial.email : raw;
}

export function resolveEmailAccount(
    config: IEmailConfigMap,
    requestedAccount?: string
): { name: string; account: IEmailAccountConfig } | null {
    const req = (requestedAccount || '').trim().toLowerCase();
    const accounts: Record<string, IEmailAccountConfig> = {};

    if (config.email && config.email.user) {
        const inferredName = config.email.host?.toLowerCase().includes('outlook') || config.email.host?.toLowerCase().includes('hotmail') || config.email.user.toLowerCase().includes('hotmail') || config.email.user.toLowerCase().includes('outlook')
            ? 'hotmail'
            : 'gmail';
        accounts[inferredName] = config.email;
        accounts['default'] = config.email;
    }

    if (config.emails) {
        for (const [key, val] of Object.entries(config.emails)) {
            if (val && val.user) accounts[key.toLowerCase()] = val;
        }
    }

    if (req) {
        if (accounts[req]) return { name: req, account: accounts[req] };
        if ((req === 'outlook' || req === 'hotmail' || req === 'live') && (accounts['hotmail'] || accounts['outlook'])) {
            const k = accounts['hotmail'] ? 'hotmail' : 'outlook';
            return { name: k, account: accounts[k] };
        }
        const matchKey = Object.keys(accounts).find(k => k.includes(req) || accounts[k].user.toLowerCase().includes(req));
        if (matchKey) return { name: matchKey, account: accounts[matchKey] };
        return null;
    }

    if (accounts['default']) {
        const firstNamed = Object.keys(accounts).find(k => k !== 'default') || 'default';
        return { name: firstNamed, account: accounts[firstNamed] || accounts['default'] };
    }
    const firstKey = Object.keys(accounts)[0];
    return firstKey ? { name: firstKey, account: accounts[firstKey] } : null;
}

function inferSmtpConfig(account: IEmailAccountConfig): { host: string; port: number; secure: boolean } {
    if (account.smtpHost) {
        return {
            host: account.smtpHost,
            port: account.smtpPort ?? 465,
            secure: account.smtpSecure ?? ((account.smtpPort ?? 465) === 465)
        };
    }
    const hostLower = (account.host || '').toLowerCase();
    const userLower = (account.user || '').toLowerCase();
    if (hostLower.includes('gmail') || userLower.endsWith('@gmail.com')) {
        return { host: 'smtp.gmail.com', port: 465, secure: true };
    }
    if (hostLower.includes('outlook') || hostLower.includes('office365') || userLower.includes('hotmail') || userLower.includes('outlook') || userLower.includes('live.com')) {
        return { host: 'smtp-mail.outlook.com', port: 587, secure: false };
    }
    return { host: account.host.replace(/^imap\./i, 'smtp.'), port: 587, secure: false };
}

function createImapClient(account: IEmailAccountConfig): ImapFlow {
    return new ImapFlow({
        host: account.host,
        port: account.port,
        secure: account.secure,
        auth: { user: account.user, pass: account.password || '' },
        logger: false
    });
}

function stripHtmlToText(html: string): string {
    const $ = cheerio.load(html);
    $('script, style, noscript').remove();
    return $('body').text().replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function extractReadableBodyFromSource(rawSource: string): string {
    const normalized = rawSource.replace(/\r\n/g, '\n');
    const headerSplitIdx = normalized.indexOf('\n\n');
    if (headerSplitIdx === -1) return normalized.trim();

    const headers = normalized.slice(0, headerSplitIdx);
    const body = normalized.slice(headerSplitIdx + 2);

    const boundaryMatch = headers.match(/boundary="?([^"\n;]+)"?/i);
    if (!boundaryMatch) {
        if (/<html|<body|<div|<p/i.test(body)) {
            return stripHtmlToText(body);
        }
        return decodeQuotedPrintableIfNeeded(headers, body).trim();
    }

    const boundary = boundaryMatch[1];
    const parts = body.split(`--${boundary}`);
    let plainPart = '';
    let htmlPart = '';

    for (const part of parts) {
        if (!part || part.trim() === '--') continue;
        const splitIdx = part.indexOf('\n\n');
        if (splitIdx === -1) continue;
        const partHeaders = part.slice(0, splitIdx);
        const partContent = part.slice(splitIdx + 2).replace(/\n--$/, '').trim();
        const decoded = decodeQuotedPrintableIfNeeded(partHeaders, partContent);

        if (/content-type:\s*text\/plain/i.test(partHeaders) && !plainPart) {
            plainPart = decoded;
        } else if (/content-type:\s*text\/html/i.test(partHeaders) && !htmlPart) {
            htmlPart = decoded;
        } else if (/boundary="?([^"\n;]+)"?/i.test(partHeaders) && !plainPart) {
            const nested = extractReadableBodyFromSource(part);
            if (nested) plainPart = nested;
        }
    }

    if (plainPart.trim()) return plainPart.trim();
    if (htmlPart.trim()) return stripHtmlToText(htmlPart);
    return body.trim();
}

function decodeQuotedPrintableIfNeeded(headers: string, content: string): string {
    if (/content-transfer-encoding:\s*base64/i.test(headers)) {
        try {
            return Buffer.from(content.replace(/\s+/g, ''), 'base64').toString('utf8');
        } catch {
            return content;
        }
    }
    if (/content-transfer-encoding:\s*quoted-printable/i.test(headers)) {
        const cleaned = content.replace(/=\n/g, '');
        return cleaned.replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    return content;
}

export interface IMimeAttachment {
    filename: string;
    buffer: Buffer;
}

export function extractAttachmentsFromMimeSource(rawSource: string): IMimeAttachment[] {
    const normalized = rawSource.replace(/\r\n/g, '\n');
    const attachments: IMimeAttachment[] = [];

    const scanBlock = (block: string) => {
        const splitIdx = block.indexOf('\n\n');
        if (splitIdx === -1) return;
        const headers = block.slice(0, splitIdx);
        const body = block.slice(splitIdx + 2);

        const boundaryMatch = headers.match(/boundary="?([^"\n;]+)"?/i);
        if (boundaryMatch) {
            const parts = body.split(`--${boundaryMatch[1]}`);
            for (const part of parts) {
                if (!part || part.trim() === '--') continue;
                scanBlock(part.replace(/^\n+/, '').replace(/\n--$/, ''));
            }
            return;
        }

        const nameMatch = headers.match(/(?:filename|name)\*?=(?:utf-8''|"?)([^"\n;]+)/i);
        if (!nameMatch) return;
        const filename = decodeURIComponent(nameMatch[1].trim().replace(/"$/g, ''));
        if (!/\.(?:pdf|docx|txt|md|json|csv|log)$/i.test(filename)) return;

        if (/content-transfer-encoding:\s*base64/i.test(headers)) {
            const b64 = body.replace(/\s+/g, '');
            if (b64) {
                attachments.push({ filename, buffer: Buffer.from(b64, 'base64') });
            }
        } else {
            attachments.push({ filename, buffer: Buffer.from(body.trim(), 'utf8') });
        }
    };

    scanBlock(normalized);
    return attachments;
}

export async function checkEmails(config: IEmailConfigMap, args: any = {}): Promise<string> {
    const resolved = resolveEmailAccount(config, args.account);
    if (!resolved || !resolved.account.password) {
        return `Email account${args.account ? ` "${args.account}"` : ''} is not configured with credentials in config.json. You can still say "open gmail" or "open hotmail" to view it in your browser, Sir.`;
    }

    const { name: accountName, account } = resolved;
    const count = Math.min(Math.max(Number(args.count) || 5, 1), 20);
    const unreadOnly = args.unread_only !== false;
    const mailbox = String(args.folder || 'INBOX');
    const searchQuery = typeof args.query === 'string' ? args.query.trim() : '';

    const client = createImapClient(account);
    try {
        await client.connect();
        const lock = await client.getMailboxLock(mailbox);
        try {
            const criteria: any = {};
            if (unreadOnly) criteria.seen = false;
            if (searchQuery) criteria.or = [{ from: searchQuery }, { subject: searchQuery }];
            const queryObj = Object.keys(criteria).length > 0 ? criteria : { all: true };

            const uids = await client.search(queryObj, { uid: true });
            const targetUids = (uids || []).slice(-count).reverse();

            if (targetUids.length === 0) {
                return unreadOnly
                    ? `No unread emails in ${accountName} (${account.user}), Sir.`
                    : `No matching emails found in ${accountName}, Sir.`;
            }

            const summaries: ISummarizedEmail[] = [];
            let idx = 1;
            for await (const msg of client.fetch(targetUids, { uid: true, envelope: true }, { uid: true })) {
                const env = msg.envelope;
                if (!env) continue;
                const fromName = env.from?.[0]?.name || '';
                const fromAddr = env.from?.[0]?.address || '';
                summaries.push({
                    index: idx++,
                    uid: msg.uid,
                    account: accountName,
                    mailbox,
                    subject: env.subject || '(No Subject)',
                    from: fromName ? `${fromName} <${fromAddr}>` : fromAddr,
                    fromAddress: fromAddr,
                    date: env.date ? new Date(env.date).toLocaleString() : '',
                    ...(env.messageId ? { messageId: env.messageId } : {})
                });
            }

            // Re-order newest first to match targetUids order
            summaries.sort((a, b) => targetUids.indexOf(a.uid) - targetUids.indexOf(b.uid));
            summaries.forEach((s, i) => { s.index = i + 1; });
            lastEmailList = summaries;

            let output = `Emails in ${accountName} (${account.user}):\n`;
            summaries.forEach((s) => {
                output += `${s.index}. "${s.subject}" from ${s.from} (${s.date})\n`;
            });
            output += `\nSay "read email 1" to read any message, or "reply to email 1" to draft a reply.`;
            return output;
        } finally {
            lock.release();
        }
    } catch (e: any) {
        return `Error checking ${accountName} emails: ${e.message}`;
    } finally {
        await client.logout().catch(() => {});
    }
}

export async function readEmail(config: IEmailConfigMap, args: any = {}): Promise<string> {
    let targetAccount = args.account as string | undefined;
    let targetUid = typeof args.uid === 'number' ? args.uid : undefined;
    let targetMailbox = String(args.folder || 'INBOX');

    const indexNum = Number(args.index);
    if (!targetUid && Number.isFinite(indexNum) && indexNum >= 1 && lastEmailList[indexNum - 1]) {
        const item = lastEmailList[indexNum - 1];
        targetUid = item.uid;
        targetAccount = targetAccount || item.account;
        targetMailbox = item.mailbox || targetMailbox;
    }

    const resolved = resolveEmailAccount(config, targetAccount);
    if (!resolved || !resolved.account.password) {
        return `Email account${targetAccount ? ` "${targetAccount}"` : ''} is not configured in config.json, Sir.`;
    }

    const { name: accountName, account } = resolved;
    const client = createImapClient(account);
    try {
        await client.connect();
        const lock = await client.getMailboxLock(targetMailbox);
        try {
            if (!targetUid) {
                const searchStr = typeof args.query === 'string' ? args.query.trim() : '';
                const criteria: any = searchStr
                    ? { or: [{ from: searchStr }, { subject: searchStr }] }
                    : { all: true };
                const uids = await client.search(criteria, { uid: true });
                if (!uids || uids.length === 0) {
                    return `I couldn't find a matching email in ${accountName}, Sir.`;
                }
                targetUid = uids[uids.length - 1];
            }

            let fetched: any = null;
            for await (const msg of client.fetch([targetUid], { uid: true, envelope: true, source: true }, { uid: true })) {
                fetched = msg;
                break;
            }

            if (!fetched) {
                return `I couldn't load that email (UID ${targetUid}) from ${accountName}, Sir.`;
            }

            const env = fetched.envelope || {};
            const fromName = env.from?.[0]?.name || '';
            const fromAddr = env.from?.[0]?.address || '';
            const rawSource = fetched.source ? fetched.source.toString('utf8') : '';
            const bodyText = extractReadableBodyFromSource(rawSource).slice(0, 3500);

            let attachmentNotes = '';
            const attachments = extractAttachmentsFromMimeSource(rawSource);
            if (attachments.length > 0) {
                const extractedParts: string[] = [];
                for (const att of attachments.slice(0, 3)) {
                    try {
                        const text = await extractDocumentBufferText(att.filename, att.buffer);
                        extractedParts.push(`--- Attachment: ${att.filename} ---\n${text.slice(0, 1800)}`);
                    } catch (e: any) {
                        extractedParts.push(`--- Attachment: ${att.filename} (could not parse: ${e.message}) ---`);
                    }
                }
                attachmentNotes = `\n\n${extractedParts.join('\n\n')}`;
            }

            lastReadEmail = {
                index: Number.isFinite(indexNum) ? indexNum : 1,
                uid: fetched.uid,
                account: accountName,
                mailbox: targetMailbox,
                subject: env.subject || '(No Subject)',
                from: fromName ? `${fromName} <${fromAddr}>` : fromAddr,
                fromAddress: fromAddr,
                date: env.date ? new Date(env.date).toLocaleString() : '',
                ...(env.messageId ? { messageId: env.messageId } : {}),
                text: `${bodyText}${attachmentNotes}`
            };

            return `Email from ${lastReadEmail.from}\nSubject: ${lastReadEmail.subject}\nDate: ${lastReadEmail.date}\n\n${bodyText || '(Empty body)'}${attachmentNotes}`;
        } finally {
            lock.release();
        }
    } catch (e: any) {
        return `Error reading email from ${accountName}: ${e.message}`;
    } finally {
        await client.logout().catch(() => {});
    }
}

export function getLastReadEmail(): IReadEmailDetail | null {
    return lastReadEmail;
}

export function getLastEmailList(): ISummarizedEmail[] {
    return lastEmailList;
}

export async function sendEmailViaSmtp(config: IEmailConfigMap, payload: IDraftEmailPayload): Promise<string> {
    const resolved = resolveEmailAccount(config, payload.account);
    if (!resolved || !resolved.account.password) {
        return `Email account${payload.account ? ` "${payload.account}"` : ''} is not configured with credentials in config.json, Sir.`;
    }
    const { name: accountName, account } = resolved;
    const to = resolveEmailRecipient(payload.to);
    if (!to || !to.includes('@')) {
        return `I don't have a valid email address for "${payload.to}", Sir. Please provide their email address or save them as a contact first.`;
    }

    const smtp = inferSmtpConfig(account);
    const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: account.user, pass: account.password }
    });

    try {
        await transporter.sendMail({
            from: account.user,
            to,
            subject: payload.subject || '(No Subject)',
            text: payload.body,
            ...(payload.inReplyTo ? { inReplyTo: payload.inReplyTo } : {}),
            ...(payload.references ? { references: payload.references } : {})
        });
        return `Email sent from ${accountName} (${account.user}) to ${to} with subject "${payload.subject}", Sir.`;
    } catch (e: any) {
        return `Failed to send email via ${accountName}: ${e.message}`;
    }
}

export async function checkUnreadSummaryForWatcher(config: IEmailConfigMap): Promise<Array<{ account: string; uid: number; subject: string; from: string }>> {
    const targets: Array<{ name: string; account: IEmailAccountConfig }> = [];
    if (config.email && config.email.user && config.email.password) {
        const defaultResolved = resolveEmailAccount(config);
        if (defaultResolved) targets.push(defaultResolved);
    }
    if (config.emails) {
        for (const [k, acc] of Object.entries(config.emails)) {
            if (acc && acc.user && acc.password && !targets.some(t => t.account.user === acc.user)) {
                targets.push({ name: k, account: acc });
            }
        }
    }

    const results: Array<{ account: string; uid: number; subject: string; from: string }> = [];
    for (const target of targets) {
        const client = createImapClient(target.account);
        try {
            await client.connect();
            const lock = await client.getMailboxLock('INBOX');
            try {
                const uids = await client.search({ seen: false }, { uid: true });
                const latest = (uids || []).slice(-3);
                if (latest.length > 0) {
                    for await (const msg of client.fetch(latest, { uid: true, envelope: true }, { uid: true })) {
                        const env = msg.envelope;
                        if (!env) continue;
                        results.push({
                            account: target.name,
                            uid: msg.uid,
                            subject: env.subject || '(No Subject)',
                            from: env.from?.[0]?.name || env.from?.[0]?.address || 'Unknown sender'
                        });
                    }
                }
            } finally {
                lock.release();
            }
        } catch {
            // Silently ignore transient polling failures
        } finally {
            await client.logout().catch(() => {});
        }
    }
    return results;
}

export function classifyEmailCategory(subject: string, from: string): 'Urgent / Action' | 'Receipts & Bills' | 'Newsletters & Promos' | 'Direct / Other' {
    const s = subject.toLowerCase();
    const f = from.toLowerCase();
    if (/\b(urgent|asap|action required|security alert|verify|password|deadline|interview|meeting|missed)\b/i.test(s)) {
        return 'Urgent / Action';
    }
    if (/\b(receipt|invoice|order|payment|statement|bill|shipped|delivery|subscription|charged)\b/i.test(s) || /\b(billing|receipts|orders)\b/i.test(f)) {
        return 'Receipts & Bills';
    }
    if (/\b(newsletter|digest|unsubscribe|sale|discount|% off|deal|promo|weekly|update|noreply|no-reply)\b/i.test(`${s} ${f}`)) {
        return 'Newsletters & Promos';
    }
    return 'Direct / Other';
}

export async function triageInbox(config: IEmailConfigMap, args: any = {}): Promise<string> {
    const resolved = resolveEmailAccount(config, args.account);
    if (!resolved || !resolved.account.password) {
        return `Email account${args.account ? ` "${args.account}"` : ''} is not configured with credentials, Sir.`;
    }
    const { name: accountName, account } = resolved;
    const count = Math.min(Math.max(Number(args.count) || 15, 1), 30);
    const unreadOnly = args.unread_only !== false;

    const client = createImapClient(account);
    try {
        await client.connect();
        const lock = await client.getMailboxLock('INBOX');
        try {
            const criteria: any = unreadOnly ? { seen: false } : { all: true };
            const uids = await client.search(criteria, { uid: true });
            const targetUids = (uids || []).slice(-count).reverse();
            if (targetUids.length === 0) {
                return unreadOnly
                    ? `Inbox zero in ${accountName} (${account.user}) — no unread emails to triage, Sir.`
                    : `No emails found in ${accountName} to triage, Sir.`;
            }

            const buckets: Record<string, ISummarizedEmail[]> = {
                'Urgent / Action': [],
                'Direct / Other': [],
                'Receipts & Bills': [],
                'Newsletters & Promos': []
            };
            const orderedSummaries: ISummarizedEmail[] = [];

            for await (const msg of client.fetch(targetUids, { uid: true, envelope: true }, { uid: true })) {
                const env = msg.envelope;
                if (!env) continue;
                const fromName = env.from?.[0]?.name || '';
                const fromAddr = env.from?.[0]?.address || '';
                orderedSummaries.push({
                    index: 0,
                    uid: msg.uid,
                    account: accountName,
                    mailbox: 'INBOX',
                    subject: env.subject || '(No Subject)',
                    from: fromName ? `${fromName} <${fromAddr}>` : fromAddr,
                    fromAddress: fromAddr,
                    date: env.date ? new Date(env.date).toLocaleString() : '',
                    ...(env.messageId ? { messageId: env.messageId } : {})
                });
            }

            orderedSummaries.sort((a, b) => targetUids.indexOf(a.uid) - targetUids.indexOf(b.uid));
            orderedSummaries.forEach((s, i) => {
                s.index = i + 1;
                buckets[classifyEmailCategory(s.subject, s.from)].push(s);
            });
            lastEmailList = orderedSummaries;

            const sections = Object.entries(buckets)
                .filter(([, list]) => list.length > 0)
                .map(([cat, list]) => `${cat} (${list.length}):\n` + list.map(m => `  #${m.index} "${m.subject}" — ${m.from}`).join('\n'));

            return `Inbox triage for ${accountName} (${orderedSummaries.length} ${unreadOnly ? 'unread ' : ''}emails):\n\n${sections.join('\n\n')}\n\nSay "read email <#>" or "reply to email <#>" to act on any item.`;
        } finally {
            lock.release();
        }
    } catch (e: any) {
        return `Error triaging ${accountName} inbox: ${e.message}`;
    } finally {
        await client.logout().catch(() => {});
    }
}

export interface IEmailEventSuggestion {
    title: string;
    when: string;
}

/** Detect an actionable date/time event inside an email subject + body for one-click calendar creation. */
export function extractEmailEventSuggestion(subject: string, bodyText: string): IEmailEventSuggestion | null {
    const cleanSubject = String(subject || '')
        .replace(/^(?:(?:re|fwd|fw|invitation|invite)\s*:\s*)+/i, '')
        .trim();
    const haystack = `${cleanSubject}\n${String(bodyText || '').slice(0, 2500)}`.replace(/\s+/g, ' ');
    if (!haystack.trim()) return null;

    const eventHint = /\b(meeting|call|sync|appointment|interview|webinar|demo|standup|review|session|flight|dinner|lunch|calendar|schedule|invite|deadline|due)\b/i.test(haystack);

    let when = '';

    // 1. YYYY-MM-DD with optional time
    const isoMatch = haystack.match(/\b(20\d{2}-\d{2}-\d{2})(?:\s*(?:at|@|,)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\b/i);
    if (isoMatch) {
        when = isoMatch[2] ? `${isoMatch[1]} ${isoMatch[2].trim()}` : isoMatch[1];
    }

    // 2. Relative day / weekday + explicit time ("tomorrow at 3pm", "Friday at 14:00")
    if (!when) {
        const relMatch = haystack.match(/\b((?:today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)))\s+(?:at|@)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d)\b/i);
        if (relMatch) {
            when = `${relMatch[1].trim()} at ${relMatch[2].trim()}`;
        }
    }

    // 3. Named month ("Dec 25, 2026 at 2:30 PM" or "January 5 at 11am")
    if (!when) {
        const monthMatch = haystack.match(/\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*20\d{2})?)(?:\s*(?:at|@|,)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)))?\b/i);
        if (monthMatch && (monthMatch[2] || eventHint)) {
            when = monthMatch[2] ? `${monthMatch[1].trim()} ${monthMatch[2].trim()}` : monthMatch[1].trim();
        }
    }

    // 4. Numeric date MM/DD(/YYYY) + explicit time
    if (!when) {
        const numMatch = haystack.match(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*(?:at|@|,)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d)\b/i);
        if (numMatch) {
            when = `${numMatch[1]} at ${numMatch[2].trim()}`;
        }
    }

    if (!when) return null;

    return {
        title: (cleanSubject || 'Email Event').slice(0, 80),
        when
    };
}
