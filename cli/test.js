const assert = require('assert');
const fs = require('fs');
const path = require('path');

const lm = require('./dist/lmStudioClient.js');
const email = require('./dist/emailAutomation.js');
const browser = require('./dist/browserAutomation.js');
const extras = require('./dist/automationExtras.js');
const spotifyPlaylists = require('./dist/spotifyPlaylists.js');

let passed = 0;
const queue = [];
function test(name, fn) {
    queue.push(async () => {
        await fn();
        passed++;
        console.log(`PASS: ${name}`);
    });
}

test('lmStudioClient: URL & dual-model routing', () => {
    assert.strictEqual(
        lm.getLmStudioBaseUrl({ llm_endpoint: 'http://localhost:1234/v1/chat/completions', model: 'main' }),
        'http://localhost:1234'
    );
    const cfg = { llm_endpoint: '', model: 'main', fast_model: 'fast', heavy_model: 'heavy' };
    assert.strictEqual(lm.selectModelForTurn(cfg, { isSimpleChat: true }), 'fast');
    assert.strictEqual(lm.selectModelForTurn(cfg, { needsVision: true }), 'heavy');
    assert.strictEqual(lm.selectModelForTurn(cfg, { isCoding: true }), 'heavy');
    assert.strictEqual(lm.selectModelForTurn(cfg, { depth: 2 }), 'heavy');
    assert.strictEqual(lm.selectModelForTurn(cfg, {}), 'main');
});

test('emailAutomation: multi-account resolution & recipient lookup', () => {
    const cfg = {
        email: { host: 'imap.gmail.com', port: 993, secure: true, user: 'me@gmail.com', password: 'pw' },
        emails: {
            hotmail: { host: 'outlook.office365.com', port: 993, secure: true, user: 'me@hotmail.com', password: 'pw2' }
        }
    };
    const gmail = email.resolveEmailAccount(cfg, 'gmail');
    const hotmail = email.resolveEmailAccount(cfg, 'hotmail');
    const outlook = email.resolveEmailAccount(cfg, 'outlook');
    assert.strictEqual(gmail.account.user, 'me@gmail.com');
    assert.strictEqual(hotmail.account.user, 'me@hotmail.com');
    assert.strictEqual(outlook.account.user, 'me@hotmail.com');
    assert.strictEqual(email.resolveEmailRecipient('alice@example.com'), 'alice@example.com');
});

test('browserAutomation: webmail aliases', () => {
    assert.strictEqual(browser.resolveWebmailOrAliasUrl('gmail'), 'https://mail.google.com');
    assert.strictEqual(browser.resolveWebmailOrAliasUrl('hotmail'), 'https://outlook.live.com/mail/');
    assert.strictEqual(browser.resolveWebmailOrAliasUrl('outlook'), 'https://outlook.live.com/mail/');
    assert.strictEqual(browser.resolveWebmailOrAliasUrl('unknown-site'), null);
});

test('automationExtras: time parsing & dangerous command detection', () => {
    assert.strictEqual(extras.parseDelaySeconds('remind me in 5 minutes to stretch'), 300);
    assert.strictEqual(extras.parseDelaySeconds('in 2 hours check oven'), 7200);
    assert.strictEqual(extras.parseDailyTime24h('at 8:30 pm'), '20:30');
    assert.strictEqual(extras.parseDailyTime24h('at 12:15 am'), '00:15');

    assert.ok(extras.isDangerousCommand('Remove-Item -Recurse -Force C:\\temp'));
    assert.ok(extras.isDangerousCommand('git reset --hard HEAD~1'));
    assert.ok(extras.isDangerousCommand('Stop-Process -Name chrome'));
    assert.strictEqual(extras.isDangerousCommand('npm run build'), null);
    assert.strictEqual(extras.isDangerousCommand('git status'), null);
});

test('automationExtras: reminder lifecycle without leaking state', () => {
    const remindersPath = path.join(__dirname, 'jarvis_reminders.json');
    const hadFile = fs.existsSync(remindersPath);
    const backup = hadFile ? fs.readFileSync(remindersPath, 'utf8') : null;
    try {
        const created = extras.createReminder({ message: '__unit_test_reminder__', delaySeconds: 1 });
        assert.ok(created.item.id);
        assert.ok(extras.listRemindersText().includes('__unit_test_reminder__'));
        const due = extras.popDueReminders(created.item.triggerAt + 10);
        assert.ok(due.some(r => r.id === created.item.id));
    } finally {
        if (hadFile && backup !== null) fs.writeFileSync(remindersPath, backup, 'utf8');
        else if (fs.existsSync(remindersPath)) fs.unlinkSync(remindersPath);
    }
});

test('spotifyPlaylists: fuzzy & typo-tolerant library matching', () => {
    const sample = [
        { id: 'pl1', name: 'Gym Beast Mode' },
        { id: 'pl2', name: 'Late Night Lofi Chill' },
        { id: 'pl3', name: '90s Hip Hop Classics' }
    ];
    assert.strictEqual(spotifyPlaylists.normalizePlaylistQuery('open spotify and play my gym playlist'), 'gym');
    assert.strictEqual(spotifyPlaylists.findBestUserPlaylistMatch('play my gym playlist', sample).id, 'pl1');
    assert.strictEqual(spotifyPlaylists.findBestUserPlaylistMatch('play my jim playlist', sample).id, 'pl1');
    assert.strictEqual(spotifyPlaylists.findBestUserPlaylistMatch('play my late night lofi', sample).id, 'pl2');
    const bare = spotifyPlaylists.findBestUserPlaylistMatch('play my playlist', sample, 'pl1');
    assert.ok(bare && bare.id !== 'pl1');
});

test('systemAndFiles destructive check, file search, PDF/DOCX & health alerts', async () => {
    const sys = require('./dist/systemAndFiles.js');
    assert.strictEqual(sys.isPowerActionDestructive('sleep'), true);
    assert.strictEqual(sys.isPowerActionDestructive('restart'), true);
    assert.strictEqual(sys.isPowerActionDestructive('lock'), false);
    assert.strictEqual(sys.isPowerActionDestructive('mute'), false);
    const found = sys.searchUserFiles('package', __dirname);
    assert.ok(Array.isArray(found.matches) && found.matches.some((m) => m.name === 'package.json'));
    const docText = await sys.readUserDocument(path.join(__dirname, 'package.json'));
    assert.ok(docText.includes('jarvis-cli'));
    const txtExtracted = await sys.extractDocumentBufferText('notes.md', Buffer.from('# Hello PDF/DOCX', 'utf8'));
    assert.strictEqual(txtExtracted, '# Hello PDF/DOCX');
    const alerts = await sys.checkSystemAlertConditions();
    assert.ok(Array.isArray(alerts));
});

test('automationExtras: clipboard history ring buffer & search', () => {
    const clipFile = path.join(__dirname, 'jarvis_clipboard_history.json');
    const backup = fs.existsSync(clipFile) ? fs.readFileSync(clipFile, 'utf8') : null;
    try {
        assert.strictEqual(extras.recordClipboardEntry('first-clip-item'), true);
        assert.strictEqual(extras.recordClipboardEntry('first-clip-item'), false);
        assert.strictEqual(extras.recordClipboardEntry('second-clip-item'), true);
        const entries = extras.getClipboardHistoryEntries();
        assert.strictEqual(entries[0].text, 'second-clip-item');
        assert.strictEqual(entries[1].text, 'first-clip-item');
        assert.ok(extras.getClipboardHistoryText().includes('second-clip-item'));
        assert.strictEqual(extras.searchClipboardHistory('first-clip').length, 1);
    } finally {
        if (backup !== null) fs.writeFileSync(clipFile, backup, 'utf8');
        else if (fs.existsSync(clipFile)) fs.unlinkSync(clipFile);
    }
});

test('automationExtras: todos CRUD & focus Pomodoro timer', () => {
    const todosFile = path.join(__dirname, 'jarvis_todos.json');
    const statsFile = path.join(__dirname, 'jarvis_focus_stats.json');
    const todosBackup = fs.existsSync(todosFile) ? fs.readFileSync(todosFile, 'utf8') : null;
    const statsBackup = fs.existsSync(statsFile) ? fs.readFileSync(statsFile, 'utf8') : null;
    try {
        const added = extras.addTodo('__unit_test_todo__');
        assert.strictEqual(added.item.status, 'pending');
        assert.ok(extras.listTodosText().includes('__unit_test_todo__'));
        assert.ok(extras.toggleTodo(added.item.id, 'completed').includes('completed'));
        assert.ok(extras.deleteTodo(added.item.id).includes('Deleted todo'));

        const started = extras.startFocusSession(15, 'Unit Test Focus');
        assert.strictEqual(started.state.durationMinutes, 15);
        assert.strictEqual(extras.getFocusStatus().active, true);
        const done = extras.popFocusCompletion(started.state.endsAt + 1000);
        assert.ok(done && done.message.includes('Focus session complete'));
        assert.ok(extras.stopFocusSession().includes('Stopped'));
    } finally {
        if (todosBackup !== null) fs.writeFileSync(todosFile, todosBackup, 'utf8');
        else if (fs.existsSync(todosFile)) fs.unlinkSync(todosFile);
        if (statsBackup !== null) fs.writeFileSync(statsFile, statsBackup, 'utf8');
        else if (fs.existsSync(statsFile)) fs.unlinkSync(statsFile);
    }
});

test('configManager: split config & secrets merge/save', () => {
    const os = require('os');
    const cm = require('./dist/configManager.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cfg-'));
    try {
        fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
            llm_endpoint: 'http://localhost:1234/v1/chat/completions',
            model: 'test-model',
            system_prompt: 'hi',
            spotify_client_id: 'cid',
            email: { host: 'imap.gmail.com', port: 993, secure: true, user: 'u@example.com' }
        }), 'utf8');
        cm.saveSplitConfig(tmpDir, {
            llm_endpoint: 'http://localhost:1234/v1/chat/completions',
            model: 'test-model',
            system_prompt: 'hi',
            spotify_client_id: 'cid',
            spotify_client_secret: 'supersecret',
            home_assistant_token: 'hatoken',
            google_client_secret: 'gsecret',
            calendar_ics_url: 'https://calendar.google.com/secret.ics',
            email: { host: 'imap.gmail.com', port: 993, secure: true, user: 'u@example.com', password: 'pw' }
        });
        const rawCfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf8'));
        assert.strictEqual(rawCfg.spotify_client_secret, undefined);
        assert.strictEqual(rawCfg.home_assistant_token, undefined);
        assert.strictEqual(rawCfg.google_client_secret, undefined);
        assert.strictEqual(rawCfg.calendar_ics_url, undefined);
        assert.strictEqual(rawCfg.email.password, undefined);
        const merged = cm.loadMergedConfig(tmpDir);
        assert.strictEqual(merged.spotify_client_secret, 'supersecret');
        assert.strictEqual(merged.home_assistant_token, 'hatoken');
        assert.strictEqual(merged.google_client_secret, 'gsecret');
        assert.strictEqual(merged.calendar_ics_url, 'https://calendar.google.com/secret.ics');
        assert.strictEqual(merged.email.password, 'pw');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('systemAndFiles: cleanupTempMediaFiles preserves cache and recent files', () => {
    const os = require('os');
    const sys = require('./dist/systemAndFiles.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-media-'));
    try {
        const oldWav = path.join(tmpDir, 'wake_12345.wav');
        const oldPng = path.join(tmpDir, 'screen_12345.png');
        const freshWav = path.join(tmpDir, 'tts_chunk_99999_0.wav');
        const keepDir = path.join(tmpDir, 'cache');
        fs.mkdirSync(keepDir);
        const cachedWav = path.join(keepDir, 'cached.wav');
        fs.writeFileSync(oldWav, 'old');
        fs.writeFileSync(oldPng, 'old');
        fs.writeFileSync(freshWav, 'new');
        fs.writeFileSync(cachedWav, 'keep');

        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
        fs.utimesSync(oldWav, twoHoursAgo, twoHoursAgo);
        fs.utimesSync(oldPng, twoHoursAgo, twoHoursAgo);

        const res = sys.cleanupTempMediaFiles(tmpDir, 60 * 60 * 1000);
        assert.strictEqual(res.deleted, 2);
        assert.strictEqual(fs.existsSync(oldWav), false);
        assert.strictEqual(fs.existsSync(oldPng), false);
        assert.strictEqual(fs.existsSync(freshWav), true);
        assert.strictEqual(fs.existsSync(cachedWav), true);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('emailAutomation: triage classification & MIME attachment extraction', () => {
    assert.strictEqual(email.classifyEmailCategory('URGENT: Action Required on Invoice', 'boss@company.com'), 'Urgent / Action');
    assert.strictEqual(email.classifyEmailCategory('Your Amazon order has shipped', 'orders@amazon.com'), 'Receipts & Bills');
    assert.strictEqual(email.classifyEmailCategory('Weekly tech newsletter - unsubscribe', 'news@example.com'), 'Newsletters & Promos');

    const rawMime = [
        'Content-Type: multipart/mixed; boundary="BOUND"',
        '',
        '--BOUND',
        'Content-Type: text/plain; charset="utf-8"',
        '',
        'See attached notes.',
        '--BOUND',
        'Content-Type: text/plain; name="notes.txt"',
        'Content-Disposition: attachment; filename="notes.txt"',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from('Hello attachment!').toString('base64'),
        '--BOUND--'
    ].join('\r\n');
    const atts = email.extractAttachmentsFromMimeSource(rawMime);
    assert.strictEqual(atts.length, 1);
    assert.strictEqual(atts[0].filename, 'notes.txt');
    assert.strictEqual(atts[0].buffer.toString('utf8'), 'Hello attachment!');
});

test('briefingAndMedia date parsing, calendar persistence & upcoming alerts', async () => {
    const bm = require('./dist/briefingAndMedia.js');
    const calFile = path.join(__dirname, 'jarvis_calendar.json');
    const backup = fs.existsSync(calFile) ? fs.readFileSync(calFile, 'utf8') : null;
    try {
        const parsed = bm.parseNaturalEventDateTime('today 3:30pm');
        assert.ok(/^\d{4}-\d{2}-\d{2}T15:30$/.test(parsed), `Unexpected parsed datetime: ${parsed}`);
        const now = new Date();
        const in5 = new Date(now.getTime() + 5 * 60000);
        const hhmm = `${String(in5.getHours()).padStart(2, '0')}:${String(in5.getMinutes()).padStart(2, '0')}`;
        const added = bm.addCalendarEvent('Unit Test Standup', `today ${hhmm}`);
        assert.strictEqual(added.event.title, 'Unit Test Standup');
        const summary = await bm.getTodaysCalendarSummary();
        assert.ok(summary.includes('Unit Test Standup'));
        const upcoming = await bm.getUpcomingCalendarSummary(7);
        assert.ok(upcoming.includes('Unit Test Standup'));
        const dueSoon = await bm.popUpcomingCalendarAlerts(10, undefined, now.getTime());
        assert.ok(dueSoon.some((a) => a.title === 'Unit Test Standup'));
        assert.ok(bm.deleteCalendarEvent(added.event.id).includes('Deleted calendar event'));

        const xml = '<transcript><text start="12.5" dur="2.0">Hello &amp; welcome</text></transcript>';
        assert.strictEqual(bm.parseTimedTextXml(xml), '[00:12] Hello & welcome');

        // ICS RRULE expansion & VCALENDAR export
        const icsSample = [
            'BEGIN:VCALENDAR',
            'BEGIN:VEVENT',
            'DTSTART:20261221T090000',
            'RRULE:FREQ=DAILY;COUNT=3',
            'SUMMARY:Daily Sync',
            'END:VEVENT',
            'END:VCALENDAR'
        ].join('\r\n');
        const expanded = bm.expandIcsEventsForDates(icsSample, ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
        assert.strictEqual(expanded.length, 3);
        assert.strictEqual(expanded[1].time, '09:00');
        const exported = bm.exportLocalCalendarAsIcs();
        assert.ok(exported.includes('BEGIN:VCALENDAR') && exported.includes('END:VCALENDAR'));
    } finally {
        if (backup !== null) fs.writeFileSync(calFile, backup, 'utf8');
        else if (fs.existsSync(calFile)) fs.unlinkSync(calFile);
    }
});

test('workspaceAndSmartHome presets & webhooks', () => {
    const ws = require('./dist/workspaceAndSmartHome.js');
    const presets = ws.loadWorkspacePresets();
    assert.ok(presets.coding && presets.study && presets.chill);
    const routines = ws.loadRoutines();
    assert.ok(routines.morning_start && routines.night_mode && routines.focus_time);
    assert.ok(ws.listRoutinesText().includes('night_mode'));
    const hooksFile = path.join(__dirname, 'jarvis_webhooks.json');
    const backup = fs.existsSync(hooksFile) ? fs.readFileSync(hooksFile, 'utf8') : null;
    try {
        const saved = ws.saveWebhookAction({ name: 'test_lamp', url: 'http://localhost:9999/lamp', method: 'POST' });
        assert.ok(saved.includes('test_lamp'));
        assert.ok(ws.listWebhooksText().includes('test_lamp'));
    } finally {
        if (backup !== null) fs.writeFileSync(hooksFile, backup, 'utf8');
        else if (fs.existsSync(hooksFile)) fs.unlinkSync(hooksFile);
    }

    const trgFile = path.join(__dirname, 'jarvis_triggers.json');
    const trgBackup = fs.existsSync(trgFile) ? fs.readFileSync(trgFile, 'utf8') : null;
    try {
        ws.saveTriggerRule({ name: 'Low Battery Saver', type: 'battery_below', threshold: 20, routineName: 'night_mode' });
        ws.saveTriggerRule({ name: 'VS Code Coding', type: 'app_launched', appProcess: 'code', routineName: 'focus_time' });
        const fired = ws.evaluateTriggers({ batteryPct: 12, isCharging: false, newlyOpenedApps: ['Code'] });
        assert.strictEqual(fired.length, 2);
    } finally {
        if (trgBackup !== null) fs.writeFileSync(trgFile, trgBackup, 'utf8');
        else if (fs.existsSync(trgFile)) fs.unlinkSync(trgFile);
    }
});

test('knowledgeBase: chunking, indexing & BM25 search', async () => {
    const os = require('os');
    const kb = require('./dist/knowledgeBase.js');
    const kbIdxFile = path.join(__dirname, 'jarvis_kb_index.json');
    const kbIdxBackup = fs.existsSync(kbIdxFile) ? fs.readFileSync(kbIdxFile, 'utf8') : null;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-kb-'));
    try {
        fs.writeFileSync(path.join(tmpDir, 'lease_notes.txt'), 'Apartment lease renewal notice requires 60 days written notice before end of term.', 'utf8');
        fs.writeFileSync(path.join(tmpDir, 'grocery.md'), 'Milk, eggs, sourdough bread, coffee beans.', 'utf8');
        const idxStats = await kb.indexKnowledgeFolders([tmpDir], true);
        assert.strictEqual(idxStats.indexedFiles, 2);
        const searchRes = await kb.searchKnowledgeBase('lease renewal notice', 3);
        assert.ok(searchRes.matches.length > 0 && searchRes.matches[0].fileName === 'lease_notes.txt');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        if (kbIdxBackup !== null) fs.writeFileSync(kbIdxFile, kbIdxBackup, 'utf8');
        else if (fs.existsSync(kbIdxFile)) fs.unlinkSync(kbIdxFile);
    }
});

test('systemAndFiles: git status, telemetry snapshot & whisper model listing', async () => {
    const sys = require('./dist/systemAndFiles.js');
    const gs = await sys.getGitStatusSummary(path.join(__dirname, '..'));
    assert.strictEqual(typeof gs.isRepo, 'boolean');
    assert.ok((await sys.killProcessSafe('')).includes('specify'));
    const snap = await sys.getFastTelemetrySnapshot(false);
    assert.strictEqual(typeof snap.ramUsedPct, 'number');

    const whisperRunner = require('./electron/whisper-runner.js');
    assert.ok(Array.isArray(whisperRunner.listWhisperModels()));
    assert.ok(typeof whisperRunner.getActiveWhisperModel() === 'string');

    assert.strictEqual(typeof browser.browserTabs, 'function');
    const kb = require('./dist/knowledgeBase.js');
    assert.ok(Math.abs(kb.cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);
    assert.strictEqual(kb.cosineSimilarity([1, 0], [0, 1]), 0);
});

test('auditAndPersonas & piperTts: audit log, personas, RSS XML & speech prep', () => {
    const ap = require('./dist/auditAndPersonas.js');
    const piper = require('./dist/piperTts.js');

    assert.strictEqual(ap.resolvePersonaId('coding pair'), 'coding_pair');
    assert.ok(ap.getPersonaPromptAddon('tutor').includes('Patient Tutor'));

    const rssXml = '<rss><channel><title>Tech Feed</title><item><title>AI Update</title><link>https://example.com/1</link></item></channel></rss>';
    const parsedRss = ap.parseRssOrAtomXml(rssXml, 'Fallback', 3);
    assert.strictEqual(parsedRss.length, 1);
    assert.strictEqual(parsedRss[0].title, 'AI Update');

    const auditFile = path.join(__dirname, 'jarvis_audit_log.json');
    const audBackup = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8') : null;
    try {
        ap.recordAuditEntry({ toolName: 'test_tool', args: { a: 1 }, outcomePreview: 'ok', durationMs: 12, success: true });
        assert.ok(ap.loadAuditLog().some(e => e.toolName === 'test_tool'));
    } finally {
        if (audBackup !== null) fs.writeFileSync(auditFile, audBackup, 'utf8');
        else if (fs.existsSync(auditFile)) fs.unlinkSync(auditFile);
    }

    assert.strictEqual(piper.prepareTextForSpeech('Check https://example.com **now**'), 'Check now');
});

test('googleCalendar: OAuth URL & event start parsing', () => {
    const gc = require('./dist/googleCalendar.js');
    const url = gc.getGoogleAuthUrl('my-cid', 'http://127.0.0.1:3000/google/callback');
    assert.ok(url.includes('accounts.google.com/o/oauth2/v2/auth') && url.includes('client_id=my-cid') && url.includes('calendar'));
    const allDay = gc.parseGoogleEventStart({ start: { date: '2026-12-25' } });
    assert.deepStrictEqual(allDay, { date: '2026-12-25', time: 'All day' });
    const timed = gc.parseGoogleEventStart({ start: { dateTime: '2026-12-25T15:30:00' } });
    assert.strictEqual(timed.date, '2026-12-25');
    assert.strictEqual(timed.time, '15:30');
    assert.strictEqual(typeof gc.isGoogleCalendarConnected(), 'boolean');
});

test('devTools, memoryStore, email event parser & LM abort signal', async () => {
    const dev = require('./dist/devTools.js');
    const mem = require('./dist/memoryStore.js');
    const email = require('./dist/emailAutomation.js');
    const lm = require('./dist/lmStudioClient.js');

    // devTools
    const root = path.join(__dirname, '..');
    assert.strictEqual(dev.resolveWorkspacePath(root, 'cli/package.json'), path.join(root, 'cli', 'package.json'));
    const listOut = await dev.executeListDir(root, { path: 'cli' });
    assert.ok(listOut.includes('package.json'));
    const viewOut = await dev.executeViewFile(root, { path: 'cli/package.json', start_line: 1, end_line: 5 });
    assert.ok(viewOut.includes('jarvis-cli'));

    let staged = null;
    const dangerMsg = await dev.executeRunCommand(root, { command: 'Remove-Item C:\\never_run_dir -Recurse -Force' }, (p) => { staged = p; });
    assert.ok(dangerMsg.includes('Safety check') && staged && staged.kind === 'command');

    // email event extraction
    const ev1 = email.extractEmailEventSuggestion('Re: Product Sync Invite', 'Let us meet tomorrow at 3:30 PM on Zoom.');
    assert.ok(ev1 && ev1.title === 'Product Sync Invite' && /tomorrow at 3:30 PM/i.test(ev1.when));
    const ev2 = email.extractEmailEventSuggestion('Weekly Demo', 'Scheduled for 2026-12-28 10:00am in Room 4.');
    assert.ok(ev2 && ev2.when.includes('2026-12-28'));
    assert.strictEqual(email.extractEmailEventSuggestion('Hello there', 'Just checking in, no dates here.'), null);

    // memoryStore (with clean backup/restore)
    const filesToBackup = ['jarvis_action_memory.json', 'jarvis_rules.json', 'jarvis_skills.json', 'jarvis_user_profile.json'];
    const backups = {};
    for (const f of filesToBackup) {
        const p = path.join(__dirname, f);
        backups[p] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    }
    try {
        let localMemories = [];
        let lastAct = null;
        const state = {
            get actionMemories() { return localMemories; },
            setActionMemories: (next) => { localMemories = next; },
            getLastSuccessfulAction: () => lastAct,
            setLastSuccessfulAction: (entry) => { lastAct = entry; }
        };
        const remOut = await mem.executeRememberFact({ topic: 'editor', fact: 'Prefer dark mode' }, state);
        assert.ok(remOut.includes('Prefer dark mode') && localMemories.length === 1);
        const recOut = await mem.executeRecallFact({ topic: 'editor' }, localMemories);
        assert.ok(recOut.includes('Prefer dark mode'));
        const ruleOut = await mem.executeLearnRule({ rule: 'Keep replies concise', category: 'style' });
        assert.ok(ruleOut.includes('STYLE') && mem.loadRules().some(r => r.rule === 'Keep replies concise'));
        const forgetOut = await mem.executeForgetMemory({ target: 'dark mode' }, state);
        assert.ok(forgetOut.includes('Removed') && localMemories.length === 0);
        mem.extractImplicitLearnings('My name is Alex', localMemories);
        assert.strictEqual(mem.loadUserProfile().name, 'Alex');
        assert.strictEqual(mem.shouldRememberLastActionRequest('please remember what you did'), true);
    } finally {
        for (const [p, raw] of Object.entries(backups)) {
            if (raw !== null) fs.writeFileSync(p, raw, 'utf8');
            else if (fs.existsSync(p)) fs.unlinkSync(p);
        }
    }

    // AbortSignal in callLmStudioChat fails fast before touching network
    const ac = new AbortController();
    ac.abort();
    let aborted = false;
    try {
        await lm.callLmStudioChat(
            { llm_endpoint: 'http://127.0.0.1:1234/v1/chat/completions', model: 'test-model' },
            { messages: [{ role: 'user', content: 'hi' }], signal: ac.signal }
        );
    } catch (err) {
        aborted = err && err.name === 'AbortError';
    }
    assert.strictEqual(aborted, true);
});

test('webSearch: Google News RSS, DuckDuckGo, Bing relevance filter & link extraction', () => {
    const ws = require('./dist/webSearch.js');
    const cheerio = require('cheerio');

    // decodeBingUrl (base64 & base64url)
    const encoded = 'https://www.bing.com/ck/a?u=a1' + Buffer.from('https://example.com/xenon-trial', 'utf8').toString('base64');
    assert.strictEqual(ws.decodeBingUrl(encoded), 'https://example.com/xenon-trial');

    // parseGoogleNewsRss
    const rssXml = `<rss><channel><item><title>Xenon stock surges on depression trial</title><link>https://news.example.com/xenon</link><pubDate>Sun, 20 Dec 2026 10:00:00 GMT</pubDate><source>Reuters</source></item></channel></rss>`;
    const gNews = ws.parseGoogleNewsRss(rssXml, 5);
    assert.strictEqual(gNews.length, 1);
    assert.strictEqual(gNews[0].url, 'https://news.example.com/xenon');
    assert.ok(gNews[0].snippet.includes('Reuters'));

    // parseDuckDuckGoHtml
    const ddgHtml = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://biopharma.example.com/xenon')}">Xenon Phase 3 Results</a><div class="result__snippet">Vancouver biotech Xenon Pharmaceuticals shares jump.</div></div>`;
    const ddgRes = ws.parseDuckDuckGoHtml(ddgHtml, 5);
    assert.strictEqual(ddgRes.length, 1);
    assert.strictEqual(ddgRes[0].url, 'https://biopharma.example.com/xenon');

    // parseBingHtml rejects off-topic bot-wall links
    const bingHtml = `
      <li class="b_algo"><h2><a href="https://www.amazon.ca/">Amazon.ca: Low Prices</a></h2><p>Online shopping</p></li>
      <li class="b_algo"><h2><a href="https://www.globe.example/xenon-news">Xenon Pharmaceuticals trial succeeds</a></h2><p>Major depression study meets endpoint.</p></li>
    `;
    const bingRes = ws.parseBingHtml(bingHtml, 'Xenon Pharmaceuticals depression trial', 5);
    assert.strictEqual(bingRes.length, 1);
    assert.ok(bingRes[0].url.includes('xenon-news'));

    // extractKeyLinksFromHtml
    const $ = cheerio.load('<main><a href="/news/xenon-stock-soars">Xenon Pharmaceuticals shares soar after depression trial</a><a href="/login">Sign in</a></main>');
    const links = ws.extractKeyLinksFromHtml($, 'https://www.theglobeandmail.com/news/british-columbia/', 5);
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].url, 'https://www.theglobeandmail.com/news/xenon-stock-soars');
    assert.strictEqual(ws.isNewsLikeQuery('whats the news in vancouver bc'), true);
});

test('compiled server.js, piperTts.js & UI hooks presence', () => {
    const serverJs = fs.readFileSync(path.join(__dirname, 'dist', 'server.js'), 'utf8');
    const piperJs = fs.readFileSync(path.join(__dirname, 'dist', 'piperTts.js'), 'utf8');
    const devJs = fs.readFileSync(path.join(__dirname, 'dist', 'devTools.js'), 'utf8');
    const memJs = fs.readFileSync(path.join(__dirname, 'dist', 'memoryStore.js'), 'utf8');
    const wsJs = fs.readFileSync(path.join(__dirname, 'dist', 'webSearch.js'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, 'public', 'mobile.html'), 'utf8');
    const preload = fs.readFileSync(path.join(__dirname, 'electron', 'preload.js'), 'utf8');
    const mainJs = fs.readFileSync(path.join(__dirname, 'electron', 'main.js'), 'utf8');

    assert.ok(piperJs.includes('synthesizeViaWarmPiper') && piperJs.includes('--length_scale'));
    assert.ok(devJs.includes('executeRunCommand') && devJs.includes('executeViewFile') && devJs.includes('isDangerousCommand'));
    assert.ok(memJs.includes('extractImplicitLearnings') && memJs.includes('executeRememberFact'));
    assert.ok(wsJs.includes('searchWebMultiEngine') && wsJs.includes('parseGoogleNewsRss') && wsJs.includes('parseDuckDuckGoHtml'));

    for (const sym of [
        'compactChatHistoryIfNeeded',
        'truncateToolOutput',
        'set_reminder',
        'list_reminders',
        'cancel_reminder',
        'read_clipboard',
        'write_clipboard',
        'clipboard_history',
        '/api/reminders',
        '/api/events',
        'audio_chunk',
        'generatePiperSpeech',
        'fetchUserSpotifyPlaylists',
        'playlist-read-private',
        'list_spotify_playlists',
        'morning_briefing',
        'calendar_add',
        'calendar_today',
        'popUpcomingCalendarAlerts',
        'pc_health',
        'power_control',
        'checkSystemAlertConditions',
        'screenshot_to_clipboard',
        'search_user_files',
        'read_user_file',
        'extractDocumentBufferText',
        'youtube_play',
        'youtube_control',
        'youtube_summarize',
        'workspace_mode',
        'run_routine',
        'trigger_webhook',
        'triage_inbox',
        'calendar_upcoming',
        'calendar_delete',
        'manage_todos',
        'focus_timer',
        'search_knowledge_base',
        'app_volume',
        'kill_process',
        'manage_triggers',
        'git_status',
        'git_diff',
        'browser_tabs',
        'news_digest',
        'switch_persona',
        'startTelegramBridge',
        'cleanupTempMediaFiles',
        '/api/chats',
        '/api/schedule',
        '/api/clipboard',
        '/api/confirm-pending',
        '/api/knowledge',
        '/api/triggers',
        '/api/calendar.ics',
        '/api/process/kill',
        '/api/git/diff',
        '/api/audit',
        '/api/personas',
        '/google/login',
        '/google/callback',
        '/api/google/disconnect',
        'calend[ae]r',
        '/mobile',
        '/api/settings',
        '/api/upload-context',
        '/api/chat/abort',
        'isWithinDamerauLevenshteinOne',
        'lmConnected',
        'emailEvent',
        'extractEmailEventSuggestion',
        'openUrlInSpecificBrowser',
        'resolveBrowserExecutable',
        'SELF-CORRECTION & RECOVERY MODE',
        'recentToolHistory',
        'pendingConfirmationQueue',
        'EMPTY_MODEL_FALLBACK_REPLY',
        'resolveSynthesisFallbackText',
        '/api/health',
        'abortAndAwaitActiveChatTurn',
        'skipTts',
        'shouldAttachRecoveryVision',
        'stremio_play',
        'parseStremioIntent'
    ]) {
        assert.ok(serverJs.includes(sym), `server.js missing ${sym}`);
    }
    assert.ok(
        !html.includes('http://localhost:3000') &&
        html.includes('model-select') &&
        html.includes('persona-select') &&
        html.includes('watcher-toggle') &&
        html.includes('enqueueAudioChunk') &&
        html.includes('preloadAudioChunk') &&
        html.includes('renderSafeMarkdown') &&
        html.includes('startSyncedPrint') &&
        html.includes('settings-modal') &&
        html.includes('schedule-modal') &&
        html.includes('clipboard-modal') &&
        html.includes('kb-modal') &&
        html.includes('triggers-modal') &&
        html.includes('tab-audit') &&
        html.includes('setting-piper-voice') &&
        html.includes('setting-whisper-model') &&
        html.includes('setting-mic-device') &&
        html.includes('setting-speaker-device') &&
        html.includes('setting-vad') &&
        html.includes('setting-rss-feeds') &&
        html.includes('setting-google-client-id') &&
        html.includes('connectGoogleCalendar') &&
        html.includes('chat-session-select') &&
        html.includes('appendRichCards') &&
        html.includes('bargeInAndListen') &&
        html.includes('uploadDocumentFile') &&
        html.includes('customWakeWord') &&
        html.includes('setting-proactive') &&
        html.includes('setting-ha-url') &&
        html.includes('.pdf') &&
        html.includes('lm-status-pill') &&
        html.includes('abort-btn') &&
        html.includes('abortInFlightRequest') &&
        html.includes('playWakeChime') &&
        html.includes('SLASH_COMMANDS') &&
        html.includes('slash-menu') &&
        html.includes('addEmailEventToCalendar') &&
        html.includes('confirmId') &&
        html.includes('runDiagnosticsCheck') &&
        html.includes('settings-health-output')
    );
    assert.ok(mobileHtml.includes('/api/events') && mobileHtml.includes('/api/upload-context') && mobileHtml.includes('toggleVoice'));
    assert.ok(preload.includes('onHotkeyListen') && preload.includes('setHudState') && preload.includes('listWhisperModels'));
    assert.ok(mainJs.includes('globalShortcut') && mainJs.includes('Notification') && mainJs.includes('ensureHudWindow') && mainJs.includes('toggleSpotlightWindow') && mainJs.includes('setLoginItemSettings'));
});

test('reliabilityHelpers: ID-keyed confirmation queue & fallback recovery', () => {
    const {
        PendingConfirmationQueue,
        resolveSynthesisFallbackText,
        isRunawayReasoning,
        isEmptyModelResponse,
        hasUsableAssistantText,
        stripPrivateThought,
        isLikelyActionRequest,
        detectTargetDesktopApp
    } = require('./dist/reliabilityHelpers');

    const q = new PendingConfirmationQueue(5000, 10);
    const t0 = 10000;
    const emailConf = q.stage({
        kind: 'email',
        summary: 'Email Bob',
        draft: { to: 'bob@example.com', subject: 'Hi', body: 'Hello' }
    }, t0);
    const procConf = q.stage({
        kind: 'process',
        summary: 'Kill notepad.exe',
        processTarget: 'notepad.exe'
    }, t0 + 100);

    assert.strictEqual(q.count(t0 + 200), 2);
    // Consuming an unknown ID must not consume a different queued confirmation.
    assert.strictEqual(q.consume('conf_nonexistent', t0 + 200), null);
    assert.strictEqual(q.count(t0 + 200), 2);

    // Consuming by specific ID removes only that item.
    const consumedEmail = q.consume(emailConf.id, t0 + 300);
    assert.strictEqual(consumedEmail?.id, emailConf.id);
    assert.strictEqual(q.count(t0 + 300), 1);
    assert.strictEqual(q.getLatest(t0 + 300)?.id, procConf.id);

    // Re-consuming the already handled ID returns null without touching procConf.
    assert.strictEqual(q.consume(emailConf.id, t0 + 300), null);
    assert.strictEqual(q.count(t0 + 300), 1);

    // Consuming without ID takes the latest remaining item.
    assert.strictEqual(q.consume(undefined, t0 + 400)?.id, procConf.id);
    assert.strictEqual(q.hasPending(t0 + 400), false);

    // Expired confirmations are pruned automatically.
    const expiring = q.stage({ kind: 'power', summary: 'Sleep', powerAction: 'sleep' }, t0);
    assert.strictEqual(q.consume(expiring.id, t0 + 6000), null);

    // removeMatchingEmail removes staged email without touching other confirmations.
    q.stage({ kind: 'email', summary: 'Email Alice', draft: { to: 'alice@example.com', subject: 'Test', body: 'Hey' } }, t0);
    q.stage({ kind: 'process', summary: 'Kill calc', processTarget: 'calc.exe' }, t0);
    q.removeMatchingEmail('ALICE@example.com', 'test', t0 + 10);
    assert.strictEqual(q.count(t0 + 10), 1);
    assert.strictEqual(q.getLatest(t0 + 10)?.kind, 'process');

    // Short tool outputs must never be masked behind "Executed ... successfully, Sir."
    assert.strictEqual(
        resolveSynthesisFallbackText('', [{ name: 'web_search', result: '12°C, Cloudy in Vancouver.' }]),
        '12°C, Cloudy in Vancouver.'
    );
    assert.strictEqual(
        resolveSynthesisFallbackText('  It is 12°C in Vancouver.  ', [{ name: 'web_search', result: 'raw' }]),
        'It is 12°C in Vancouver.'
    );
    assert.strictEqual(
        resolveSynthesisFallbackText('', [{ name: 'spotify_control', result: '   ' }]),
        'Executed spotify_control successfully, Sir.'
    );

    // Thought-only / empty responses are detected even when finish_reason is 'stop' or 'length'.
    assert.strictEqual(stripPrivateThought('<think>checking spotify</think>'), '');
    assert.strictEqual(hasUsableAssistantText({ content: '<think>reasoning only</think>' }), false);
    assert.strictEqual(isRunawayReasoning('length', { content: '<think>truncated</think>' }), true);
    assert.strictEqual(isEmptyModelResponse({ content: '<think>hidden</think>' }), true);
    assert.strictEqual(isEmptyModelResponse({ content: 'Playing Tupac now, Sir.' }), false);
    assert.strictEqual(isEmptyModelResponse({ content: '', tool_calls: [{ function: { name: 'spotify_play' } }] }), false);
    assert.strictEqual(isLikelyActionRequest('play some Tupac', 1), true);
    assert.strictEqual(isLikelyActionRequest('tell me a joke', 0), false);
    assert.strictEqual(detectTargetDesktopApp('can you navigate stremio for me', ['stremio', 'chrome', 'spotify']), 'stremio');
    assert.strictEqual(detectTargetDesktopApp('Yes, Sir — what would you like me to open in Stremio?', ['stremio', 'chrome']), 'stremio');
    assert.strictEqual(detectTargetDesktopApp('play some Tupac on spotify', ['stremio', 'spotify']), null);
});

test('uiAutomation & spotifyController: pure helpers and controller init', () => {
    const {
        toSendKeysCombo,
        escapeSendKeysText,
        normalizeTitleForMatch,
        scoreElementNameMatch,
        isLargeContainerElement,
        adjustForWindowMovement,
        findWindowContainingPoint,
        resolveWindowHint,
        createUiAutomationController
    } = require('./dist/uiAutomation');
    const {
        toSpotifyUriComponent,
        createSpotifyController
    } = require('./dist/spotifyController');

    assert.strictEqual(toSendKeysCombo('ctrl+shift+tab'), '^+{TAB}');
    assert.strictEqual(toSendKeysCombo('win+d'), '');
    assert.strictEqual(escapeSendKeysText('Home Alone (1990) + 50%'), 'Home Alone {(}1990{)} {+} 50{%}');
    assert.strictEqual(normalizeTitleForMatch('Blog \u2010 Mozilla   Firefox'), 'Blog - Mozilla Firefox');
    assert.ok(scoreElementNameMatch('Search', 'search bar') > scoreElementNameMatch('Address and search bar', 'search bar'));
    assert.ok(
        scoreElementNameMatch('Torrentio RD 1080p Bluray', 'Torrentio RD 1080p stream entry') >
        scoreElementNameMatch('Torrentio RD', 'Torrentio RD 1080p stream entry')
    );
    assert.strictEqual(
        scoreElementNameMatch('[RD+] DebridSearch 1080p The.dog.stars.2026.mp4', 'Torrentio RD: The.dog.stars.2026.mp4'),
        0
    );

    const windows = [
        { title: 'Left App', process: 'left', x: 0, y: 0, w: 600, h: 800, minimized: false, foreground: false },
        { title: 'Right App', process: 'right', x: 800, y: 0, w: 600, h: 800, minimized: false, foreground: true }
    ];
    assert.strictEqual(isLargeContainerElement({ name: 'Right App', type: 'Pane', x: 1100, y: 400, w: 600, h: 800 }, windows), true);
    assert.strictEqual(isLargeContainerElement({ name: 'All', type: 'Button', x: 1300, y: 100, w: 60, h: 30 }, windows), false);
    assert.strictEqual(resolveWindowHint('left', windows)?.title, 'Left App');
    assert.strictEqual(resolveWindowHint('right', windows)?.title, 'Right App');
    assert.strictEqual(findWindowContainingPoint(900, 100, windows)?.title, 'Right App');
    assert.deepStrictEqual(
        adjustForWindowMovement({ x: 150, y: 250, windowTitle: 'Right App', windowX: 600, windowY: 0 }, windows),
        { x: 350, y: 250, resized: true }
    );
    assert.deepStrictEqual(
        adjustForWindowMovement({ x: 150, y: 250, windowTitle: 'Right App', windowX: 780, windowY: 10, windowW: 600, windowH: 800 }, windows),
        { x: 170, y: 240, resized: false }
    );
    assert.deepStrictEqual(
        adjustForWindowMovement({ x: 300, y: 400, windowTitle: 'Right App', windowX: 0, windowY: 0, windowW: 300, windowH: 400 }, windows),
        { x: 1400, y: 800, resized: true }
    );

    const uiCtrl = createUiAutomationController({
        baseDir: __dirname,
        audioDir: path.join(__dirname, 'public', 'audio'),
        safeJsonParse: (s) => JSON.parse(s),
        isDissatisfactionQuery: () => false
    });
    assert.strictEqual(typeof uiCtrl.executeClickElement, 'function');
    assert.deepStrictEqual(uiCtrl.getInputRecordingStatus(), { active: false, targetApp: '', eventCount: 0 });

    assert.strictEqual(toSpotifyUriComponent("Don't Stop"), 'Don%27t%20Stop');
    const spCtrl = createSpotifyController({
        port: 3000,
        authFilePath: path.join(__dirname, 'nonexistent_spotify_auth.json'),
        loadConfig: () => ({}),
        loadAppPaths: () => ({}),
        isRestrictedWindowsAppsPath: () => false,
        safeJsonParse: (s) => JSON.parse(s),
        getOpenWindows: async () => [],
        focusWindow: async () => ({ focused: false }),
        tryClickViaOcr: async () => null,
        getActionMemories: () => []
    });
    assert.strictEqual(spCtrl.isSpotifyUserConnected(), false);
    assert.strictEqual(spCtrl.getSpotifyRedirectUri(), 'http://127.0.0.1:3000/spotify/callback');
});

test('stremioController: intent parsing, result matching, stream selection & playbook', () => {
    const {
        normalizeMediaTitle,
        compactMediaTitle,
        parseStremioIntent,
        pickBestMediaResultLine,
        pickBestStreamCandidate,
        createStremioController
    } = require('./dist/stremioController');

    assert.strictEqual(normalizeMediaTitle('Spider-Man: Homecoming'), 'spider man homecoming');
    assert.strictEqual(compactMediaTitle('Spider-Man'), 'spiderman');

    assert.deepStrictEqual(
        parseStremioIntent('can you play spiderman on streamio'),
        { query: 'spiderman' }
    );
    assert.deepStrictEqual(
        parseStremioIntent('can you play spiderman 2003 movie on streami'),
        { query: 'spiderman 2003' }
    );
    assert.deepStrictEqual(
        parseStremioIntent('open stremio and watch home alone 4k with torrentio rd'),
        { query: 'home alone', quality: '4k', provider: 'torrentio rd' }
    );
    assert.deepStrictEqual(
        parseStremioIntent('play spiderman 2003 in 4k'),
        { query: 'spiderman 2003', quality: '4k' }
    );
    assert.deepStrictEqual(
        parseStremioIntent('play spiderman 2003 in 1080p', true),
        { query: 'spiderman 2003', quality: '1080p' }
    );
    assert.deepStrictEqual(
        parseStremioIntent('play spiderman 2003', true),
        { query: 'spiderman 2003' }
    );
    assert.strictEqual(parseStremioIntent('play spiderman song on youtube'), null);
    assert.strictEqual(parseStremioIntent('play a 4k youtube video'), null);
    assert.strictEqual(parseStremioIntent('can you navigate stremio for me'), null);

    const win = { title: 'Stremio', process: 'stremio-shell-ng', x: 0, y: 0, w: 2560, h: 1550, minimized: false, foreground: true };
    const ocrLines = [
        { text: 'Search or paste link', x: 950, y: 60, width: 260, height: 30 },
        { text: 'Spider-Man', x: 400, y: 560, width: 160, height: 30 },
        { text: 'Spider-Man: Homecoming', x: 700, y: 560, width: 260, height: 30 }
    ];
    const pickedTitle = pickBestMediaResultLine(ocrLines, 'spiderman', win);
    assert.strictEqual(pickedTitle?.line.text, 'Spider-Man');

    const uiEls = [
        { name: '[RD+] DebridSearch 1080p Spider-Man.mp4', type: 'Button', x: 2100, y: 350, w: 300, h: 60 },
        { name: '[RD+] Torrentio 4k Spider-Man.2002.BDRip-HEVC 1080p.mkv', type: 'Button', x: 2100, y: 450, w: 300, h: 60 },
        { name: '[RD+] Torrentio 1080p Spider-Man.2002.4K.Remaster.BluRay.mkv', type: 'Button', x: 2100, y: 550, w: 300, h: 60 }
    ];
    // Must skip [RD+] Torrentio 4k even when its inner filename says 1080p
    const pickedStream1080 = pickBestStreamCandidate(uiEls, [], 'Torrentio RD', '1080p', win, true);
    assert.strictEqual(pickedStream1080?.x, 2100);
    assert.strictEqual(pickedStream1080?.y, 550);

    // Must skip [RD+] Torrentio 1080p even if its filename mentions 4K Remaster, and pick Torrentio 4k
    const pickedStream4k = pickBestStreamCandidate(uiEls, [], 'Torrentio RD', '4k', win, true);
    assert.strictEqual(pickedStream4k?.x, 2100);
    assert.strictEqual(pickedStream4k?.y, 450);

    // When only Torrentio 4k ... 1080p is visible and 1080p is requested, must return null so caller scrolls
    assert.strictEqual(
        pickBestStreamCandidate([uiEls[1]], [], 'Torrentio RD', '1080p', win, true),
        null
    );

    // WinRT OCR misreads ("Torrenti04k") must still be rejected for 1080p even on tall 6-line cards
    const ocr4kMisread = [
        { text: '[RD+] Torrenti04k', x: 2041, y: 335, width: 152, height: 17 },
        { text: 'LAST USED', x: 2212, y: 339, width: 69, height: 9 },
        { text: 'Spider-Man: Trilogy', x: 2040, y: 366, width: 324, height: 16 },
        { text: '(2002-2007) BDRip-HEVC 1080POT HEVC-CLUB I', x: 2040, y: 388, width: 363, height: 16 },
        { text: 'D P A I Mastered in 4K', x: 2040, y: 412, width: 152, height: 16 },
        { text: 'Spider-Man (2002). mkv', x: 2040, y: 436, width: 173, height: 15 },
        { text: '4 14.53GB Rutor', x: 2063, y: 459, width: 166, height: 13 }
    ];
    assert.strictEqual(pickBestStreamCandidate([], ocr4kMisread, 'Torrentio RD', '1080p', win, true), null);
    assert.ok(pickBestStreamCandidate([], ocr4kMisread, 'Torrentio RD', '4k', win, false));

    // Multi-line OCR cluster fallback when UIA is empty
    const streamOcr = [
        { text: 'Torrentio RD', x: 2050, y: 600, width: 120, height: 24 },
        { text: '1080p Spider-Man Remaster 8.2 GB', x: 2180, y: 630, width: 260, height: 24 }
    ];
    const pickedOcrStream = pickBestStreamCandidate([], streamOcr, 'Torrentio RD', '1080p', win);
    assert.ok(pickedOcrStream && pickedOcrStream.y >= 600);

    // Filtered stream fallback: once the dropdown already selected Torrentio RD, a 1080p row
    // without the provider name repeated still matches.
    const filteredOnlyOcr = [
        { text: 'Spider-Man.2002.1080p.BluRay.x264.mkv', x: 2150, y: 420, width: 320, height: 24 }
    ];
    assert.strictEqual(pickBestStreamCandidate([], filteredOnlyOcr, 'Torrentio RD', '1080p', win, false), null);
    assert.strictEqual(pickBestStreamCandidate([], filteredOnlyOcr, 'Torrentio RD', '1080p', win, true)?.y, 432);

    const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'jarvis-stremio-test-'));
    try {
        const ctrl = createStremioController({
            baseDir: tmpDir,
            launchStremio: async () => 'Launched',
            getOpenWindows: async () => [win],
            focusWindowAndSettle: async () => ({ focused: true }),
            extractScreenText: async () => ({ text: '', lines: [], screenshotPath: '', screenshotUrl: '' }),
            getUIElementTree: async () => [],
            performMouseClick: async () => undefined,
            performMouseScroll: async () => undefined
        });
        assert.strictEqual(ctrl.loadPlaybooks().stremio.preferredQuality, '1080p');
        const updated = ctrl.saveStremioPreferences({ preferredQuality: '4k' });
        assert.strictEqual(updated.preferredQuality, '4k');
        assert.strictEqual(ctrl.loadPlaybooks().stremio.preferredQuality, '4k');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

(async () => {
    for (const runTest of queue) {
        await runTest();
    }
    console.log(`\nAll ${passed} tests passed.`);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
