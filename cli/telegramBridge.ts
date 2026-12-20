import axios from 'axios';

export interface ITelegramBridgeOptions {
    getToken: () => string | undefined;
    getAllowedChatId: () => string | undefined;
    onMessage: (text: string, chatId: string) => Promise<string>;
    onLog?: (msg: string) => void;
}

let pollingTimer: NodeJS.Timeout | null = null;
let isPolling = false;
let lastUpdateOffset = 0;
let activeToken = '';
let lastPollError = '';

export function isTelegramBridgeRunning(): boolean {
    return pollingTimer !== null;
}

export function getTelegramBridgeStatus(): { running: boolean; lastError: string } {
    return { running: pollingTimer !== null, lastError: lastPollError };
}

export function stopTelegramBridge(): void {
    if (pollingTimer) {
        clearInterval(pollingTimer);
        pollingTimer = null;
    }
    activeToken = '';
    isPolling = false;
}

export function startTelegramBridge(opts: ITelegramBridgeOptions): void {
    const token = (opts.getToken() || '').trim();
    if (!token) {
        stopTelegramBridge();
        return;
    }
    if (pollingTimer && activeToken === token) return;
    stopTelegramBridge();
    activeToken = token;
    lastPollError = '';

    const pollOnce = async () => {
        if (isPolling) return;
        const currentToken = (opts.getToken() || '').trim();
        if (!currentToken) {
            stopTelegramBridge();
            return;
        }
        isPolling = true;
        try {
            const res = await axios.get(`https://api.telegram.org/bot${currentToken}/getUpdates`, {
                params: { offset: lastUpdateOffset, timeout: 1 },
                timeout: 7000
            });
            lastPollError = '';
            const updates = Array.isArray(res.data?.result) ? res.data.result : [];
            for (const upd of updates) {
                if (typeof upd.update_id === 'number' && upd.update_id >= lastUpdateOffset) {
                    lastUpdateOffset = upd.update_id + 1;
                }
                const msg = upd.message;
                const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : '';
                const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
                if (!chatId || !text) continue;

                const allowed = (opts.getAllowedChatId() || '').trim();
                if (!allowed || allowed !== chatId) {
                    await axios.post(`https://api.telegram.org/bot${currentToken}/sendMessage`, {
                        chat_id: chatId,
                        text: `Unauthorized chat. Add chat ID "${chatId}" in JARVIS Settings -> Telegram Allowed Chat ID to pair this chat.`
                    }, { timeout: 6000 }).catch(() => {});
                    continue;
                }

                let replyText = '';
                try {
                    replyText = await opts.onMessage(text, chatId);
                } catch (e: any) {
                    replyText = `Error: ${e.message}`;
                }
                const chunks = (replyText || 'Operational, Sir.').match(/[\s\S]{1,3900}/g) || ['Operational, Sir.'];
                for (const part of chunks) {
                    await axios.post(`https://api.telegram.org/bot${currentToken}/sendMessage`, {
                        chat_id: chatId,
                        text: part
                    }, { timeout: 8000 }).catch(() => {});
                }
            }
        } catch (e: any) {
            lastPollError = e?.message || 'Telegram poll failed';
        } finally {
            isPolling = false;
        }
    };

    opts.onLog?.('[Telegram]: Bot bridge started.');
    pollingTimer = setInterval(() => { pollOnce().catch(() => {}); }, 3500);
}
