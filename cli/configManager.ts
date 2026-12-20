import * as fs from 'fs';
import * as path from 'path';

export interface IEmailConfigEntry {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password?: string | undefined;
    smtpHost?: string | undefined;
    smtpPort?: number | undefined;
    smtpSecure?: boolean | undefined;
}

export interface IJarvisConfig {
    llm_endpoint: string;
    model: string;
    fast_model?: string | undefined;
    heavy_model?: string | undefined;
    reasoning_effort?: 'low' | 'medium' | 'high' | undefined;
    system_prompt: string;
    profile?: string | undefined;
    debug?: boolean | undefined;
    stream?: boolean | undefined;
    email?: IEmailConfigEntry | undefined;
    emails?: Record<string, IEmailConfigEntry> | undefined;
    spotify_client_id?: string | undefined;
    spotify_client_secret?: string | undefined;
    speech_length_scale?: number | undefined;
    wake_word?: string | undefined;
    calendar_ics_url?: string | undefined;
    proactive_alerts?: boolean | undefined;
    home_assistant_url?: string | undefined;
    home_assistant_token?: string | undefined;
    persist_clipboard?: boolean | undefined;
    voice_barge_in?: boolean | undefined;
    piper_voice?: string | undefined;
    whisper_model?: string | undefined;
    telegram_allowed_chat_id?: string | undefined;
    telegram_bot_token?: string | undefined;
    mobile_access_token?: string | undefined;
    google_client_id?: string | undefined;
    google_client_secret?: string | undefined;
    google_calendar_id?: string | undefined;
    persona?: string | undefined;
    rss_feeds?: string[] | undefined;
}

export interface IJarvisSecrets {
    spotify_client_secret?: string | undefined;
    home_assistant_token?: string | undefined;
    email_password?: string | undefined;
    emails_passwords?: Record<string, string> | undefined;
    telegram_bot_token?: string | undefined;
    mobile_access_token?: string | undefined;
    google_client_secret?: string | undefined;
    calendar_ics_url?: string | undefined;
}

function safeJsonRead<T>(filePath: string, fallback: T): T {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    } catch {
        return fallback;
    }
}

export function resolveBaseDir(moduleDir: string): string {
    return moduleDir.endsWith('dist') ? path.join(moduleDir, '..') : moduleDir;
}

export function loadMergedConfig(baseDir: string): IJarvisConfig {
    const configPath = path.join(baseDir, 'config.json');
    if (!fs.existsSync(configPath)) {
        throw new Error(`Configuration file not found: ${configPath}`);
    }
    const cfg = safeJsonRead<IJarvisConfig>(configPath, {} as IJarvisConfig);
    const secretsPath = path.join(baseDir, 'config.secrets.json');
    const secrets = safeJsonRead<IJarvisSecrets>(secretsPath, {});

    const merged: IJarvisConfig = {
        ...cfg,
        ...(cfg.email ? { email: { ...cfg.email } } : {}),
        ...(cfg.emails ? { emails: Object.fromEntries(Object.entries(cfg.emails).map(([k, v]) => [k, { ...v }])) } : {})
    };

    if (secrets.spotify_client_secret) {
        merged.spotify_client_secret = secrets.spotify_client_secret;
    }
    if (secrets.home_assistant_token) {
        merged.home_assistant_token = secrets.home_assistant_token;
    }
    if (secrets.telegram_bot_token) {
        merged.telegram_bot_token = secrets.telegram_bot_token;
    }
    if (secrets.mobile_access_token) {
        merged.mobile_access_token = secrets.mobile_access_token;
    }
    if (secrets.google_client_secret) {
        merged.google_client_secret = secrets.google_client_secret;
    }
    if (secrets.calendar_ics_url) {
        merged.calendar_ics_url = secrets.calendar_ics_url;
    }
    if (secrets.email_password && merged.email) {
        merged.email.password = secrets.email_password;
    }
    if (secrets.emails_passwords && merged.emails) {
        for (const [k, pw] of Object.entries(secrets.emails_passwords)) {
            if (merged.emails[k] && pw) {
                merged.emails[k].password = pw;
            }
        }
    }

    return merged;
}

export function saveSplitConfig(baseDir: string, updated: IJarvisConfig): void {
    const configPath = path.join(baseDir, 'config.json');
    const secretsPath = path.join(baseDir, 'config.secrets.json');

    const existingSecrets = safeJsonRead<IJarvisSecrets>(secretsPath, {});
    const nextSecrets: IJarvisSecrets = { ...existingSecrets };

    const cleanConfig: IJarvisConfig = {
        ...updated,
        ...(updated.email ? { email: { ...updated.email } } : {}),
        ...(updated.emails ? { emails: Object.fromEntries(Object.entries(updated.emails).map(([k, v]) => [k, { ...v }])) } : {})
    };

    if (cleanConfig.spotify_client_secret) {
        nextSecrets.spotify_client_secret = cleanConfig.spotify_client_secret;
        delete cleanConfig.spotify_client_secret;
    }
    if (cleanConfig.home_assistant_token) {
        nextSecrets.home_assistant_token = cleanConfig.home_assistant_token;
        delete cleanConfig.home_assistant_token;
    }
    if (cleanConfig.telegram_bot_token) {
        nextSecrets.telegram_bot_token = cleanConfig.telegram_bot_token;
        delete cleanConfig.telegram_bot_token;
    }
    if (cleanConfig.mobile_access_token) {
        nextSecrets.mobile_access_token = cleanConfig.mobile_access_token;
        delete cleanConfig.mobile_access_token;
    }
    if (cleanConfig.google_client_secret) {
        nextSecrets.google_client_secret = cleanConfig.google_client_secret;
        delete cleanConfig.google_client_secret;
    }
    if (cleanConfig.calendar_ics_url) {
        nextSecrets.calendar_ics_url = cleanConfig.calendar_ics_url;
        delete cleanConfig.calendar_ics_url;
    } else if (!('calendar_ics_url' in updated)) {
        delete nextSecrets.calendar_ics_url;
    }
    if (cleanConfig.email?.password) {
        nextSecrets.email_password = cleanConfig.email.password;
        delete cleanConfig.email.password;
    }
    if (cleanConfig.emails) {
        const pwMap: Record<string, string> = { ...(nextSecrets.emails_passwords || {}) };
        for (const [k, entry] of Object.entries(cleanConfig.emails)) {
            if (entry.password) {
                pwMap[k] = entry.password;
                delete entry.password;
            }
        }
        if (Object.keys(pwMap).length > 0) {
            nextSecrets.emails_passwords = pwMap;
        }
    }

    fs.writeFileSync(configPath, JSON.stringify(cleanConfig, null, 4), 'utf8');
    fs.writeFileSync(secretsPath, JSON.stringify(nextSecrets, null, 4), 'utf8');
}
