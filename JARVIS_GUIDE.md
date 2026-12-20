# JARVIS Assistant — Architecture, Changes & Capabilities Guide

> Reference document for both the user and future AI sessions working in `C:\Ai\vs`.
> Code lives in `C:\Ai\vs\cli` (TypeScript compiles to `cli/dist/`).

---

## 1. Key Files & Architecture

### Backend Modules (`cli/`)
- `cli/server.ts` — Main Express server (`http://localhost:3000`, mobile `/mobile`), tool schemas (`getToolDefinitions`), intent-scoped tool selection (`TOOL_GROUPS`, `GROUP_KEYWORDS`, Damerau-Levenshtein-1 typo fallback), tool dispatcher (`executeSingleToolCall`, `handleToolCalls`), SSE streaming (`/api/events`), turn abort + serialization (`abortAndAwaitActiveChatTurn`), `skipTts` support, remote LAN token auth middleware, deterministic chat shortcuts, and consolidated 4s / 15s background tickers.
- `cli/reliabilityHelpers.ts` — ID-keyed `PendingConfirmationQueue` (5-minute TTL), thought-aware empty-response & runaway-reasoning detection (`hasUsableAssistantText`, `isRunawayReasoning`, `isEmptyModelResponse`, `isLikelyActionRequest`), and `resolveSynthesisFallbackText` (preserves short tool results without masking).
- `cli/uiAutomation.ts` — Extracted Windows UI Automation, DPI-aware mouse click/scroll, WinRT OCR via `File.OpenRead` + `AsRandomAccessStream` (`extractScreenText`, `tryClickViaOcr`), window matching/focusing (`focusWindow`, `focusWindowAndSettle`, `getOpenWindows`), browser address-bar URL reader (`getActiveBrowserUrl`), resize-aware window coordinate re-anchoring (`adjustForWindowMovement`, storing `windowW`/`windowH`), `escapeSendKeysText`, and scoped input recording (`startInputRecording`, `summarizeRecentInput`).
- `cli/spotifyController.ts` — Extracted Spotify Web API + desktop URI playback controller (`executeSpotifyPlay`, `executeSpotifyControl`, playback verification, Liked Songs playlist & random track, suggested songs queue, artist top-tracks fallback, and OAuth token refresh).
- `cli/stremioController.ts` — End-to-end Stremio navigation & playbook controller (`playOnStremio`, `parseStremioIntent`, `pickBestMediaResultLine`, `pickBestStreamCandidate`, and `jarvis_playbooks.json` preferences for preferred provider/quality).
- `cli/devTools.ts` — Workspace coding agent tool executors (`resolveWorkspacePath`, `executeViewFile`, `executeWriteToFile`, `executeReplaceFileContent`, `executeRunCommand` with danger confirmation staging, `executeGrepSearch`, `executeFindByName`, `executeListDir`).
- `cli/memoryStore.ts` — Persistent user profile, action memories, learned rules, custom skills, implicit preference/project extraction (`extractImplicitLearnings`), and deterministic memory/song phrase matchers (`jarvis_action_memory.json`, `jarvis_skills.json`, `jarvis_rules.json`, `jarvis_user_profile.json`).
- `cli/webSearch.ts` — Resilient multi-engine search (`searchWebMultiEngine` across Google News RSS, Brave with 429 cooldown, DuckDuckGo HTML, and off-topic-filtered Bing) plus webpage article link extraction (`extractKeyLinksFromHtml`).
- `cli/piperTts.ts` — Warm persistent multi-voice Piper TTS worker (`synthesizeViaWarmPiper`, `generatePiperSpeech`, `prepareTextForSpeech`, `listPiperVoices`, SHA1 phrase cache in `cli/public/audio/cache/`).
- `cli/auditAndPersonas.ts` — Persistent tool Activity/Audit Log (`jarvis_audit_log.json`), switchable Persona presets (`jarvis_formal`, `concise_operator`, `coding_pair`, `tutor`), and RSS/Atom feed digest (`fetchRssDigest`).
- `cli/lmStudioClient.ts` — Structured LM Studio chat client with `AbortSignal` cancellation, `selectModelForTurn` (`fast_model` vs `heavy_model`), `routeIntentWithLmStudio` JSON-schema classifier, `compactChatHistoryIfNeeded`, `truncateToolOutput`, `listLmStudioModels`, and `switchLmStudioModel`.
- `cli/spotifyPlaylists.ts` — Spotify OAuth library playlist fetcher, typo/fuzzy matching (`findBestUserPlaylistMatch`), track URI lookup, and caching.
- `cli/emailAutomation.ts` — Multi-account Gmail/Hotmail/Outlook IMAP/SMTP client (`imapflow` / `nodemailer`), inbox triage (`triageInbox`), PDF/DOCX/text attachment extraction, email-to-calendar date/time detection (`extractEmailEventSuggestion`), and contact lookup (`manage_contacts`).
- `cli/browserAutomation.ts` — Playwright CDP browser automation (`getActivePage`, `browserOpen`, `browserRead`, `browserClick`, `browserType`, `browserKey`, and multi-tab `browserTabs`).
- `cli/configManager.ts` — Splits non-secret configuration (`cli/config.json`) from credentials/tokens (`cli/config.secrets.json`, gitignored) and merges them cleanly at runtime.
- `cli/automationExtras.ts` — Persistent reminders/daily schedules (`jarvis_reminders.json`), natural time parsers, persistent 20-item clipboard history ring buffer (`jarvis_clipboard_history.json`) with search, persistent todos (`jarvis_todos.json`), Focus/Pomodoro timer (`jarvis_focus_stats.json`), and `isDangerousCommand` safety filter.
- `cli/systemAndFiles.ts` — Windows PC health (`pc_health`, `getPcHealthStats`, consolidated `getFastTelemetrySnapshot`), safe process termination (`killProcessSafe`), CoreAudio per-app volume/mute (`setAppVolumeOrMute`), power/brightness/lock/sleep/restart control (`power_control`), `checkSystemAlertConditions` (low battery / high RAM), screenshot-to-clipboard, user file search (`searchUserFiles`), PDF/DOCX/text document extraction (`pdf-parse`, `mammoth`, `extractDocumentBufferText`, `readUserDocument`), Git status/diff (`getGitStatusSummary`, `getGitDiffText`), and `cleanupTempMediaFiles` hourly TTL cleanup.
- `cli/knowledgeBase.ts` — Local folder RAG indexer & hybrid BM25 + optional LM Studio `/v1/embeddings` semantic search across PDFs, DOCX, notes, and code (`jarvis_kb_folders.json`, `jarvis_kb_index.json`).
- `cli/briefingAndMedia.ts` — Local calendar CRUD (`jarvis_calendar.json`), natural date parsing, `.ics` feed parsing with `RRULE` recurrence + UTC `Z` conversion (`expandIcsEventsForDates`), `.ics` export (`exportLocalCalendarAsIcs`), two-way Google Calendar sync (`addCalendarEventWithSync`, `deleteCalendarEventWithSync`), week-ahead view (`getUpcomingCalendarSummary`), `popUpcomingCalendarAlerts`, and Playwright YouTube playback/control/full transcript summarization (`youtubePlay`, `youtubeControl`, `youtubeSummarize`).
- `cli/googleCalendar.ts` — Google Calendar API v3 + OAuth2 client (`/google/login`, `/google/callback`, `jarvis_google_auth.json`) for listing, creating, and deleting Google Calendar events.
- `cli/workspaceAndSmartHome.ts` — Multi-app workspace presets (`jarvis_workspaces.json`: `coding`, `study`, `chill`), Windows `MoveWindow` left/right snapping (`snapWindowSide`), chained multi-step routines (`jarvis_routines.json`: `morning_start`, `night_mode`, `focus_time`), event-driven routine triggers (`jarvis_triggers.json`: `schedule`, `battery_below`, `ram_above`, `app_launched`), custom HTTP webhooks (`jarvis_webhooks.json`), and Home Assistant REST service triggers.
- `cli/telegramBridge.ts` — Long-polling Telegram bot bridge gated by `telegram_bot_token` and `telegram_allowed_chat_id`.

### Frontend & Desktop Shell
- `cli/public/index.html` — Web UI: safe HTML-escaped Markdown rendering with code Copy buttons, live LM Studio status pill + turn latency breakdown badges, in-flight **Cancel (`Escape`)** button (`/api/chat/abort`), slash-command autocomplete (`/` in text bar: `/briefing`, `/triage`, `/focus`, `/health`, `/git`, `/night`, `/coding`, `/news`, `/schedule`, `/kb`, `/triggers`, `/help`), WebAudio wake-word chime (`playWakeChime`) + phonetic wake matching (`jarves`/`jervis`/`jarvas`), dynamic `window.location.origin` API calls, optional voice barge-in (`voice_barge_in`), preloaded gapless `audio_chunk` playback, Brain inspector (with `📜 Activity Log` tab + Replay), Schedule/Todos/Focus modal, Clipboard History modal, Local Knowledge Base (`📚 Notes/KB`) modal, Automation Triggers (`⚡ Triggers`) modal, multi-chat thread switcher & `.md` export, inline rich interactive cards (ID-keyed Email Draft, Email-to-Calendar event suggestion, PC Health with process kill, Git Status with Run Tests/Diff, Spotify, File Search, Weather, Screenshot), Model & Persona switchers, Email alerts toggle, drag-and-drop & `📎` document upload, synced word-by-word TTS printing (`startSyncedPrint`), and `⚙️ Settings` modal (Piper voice, Whisper model, Mic/Speaker devices, VAD sensitivity, RSS feeds, Telegram & Mobile token, plus live **🩺 System Diagnostics** via `/api/health`).
- `cli/public/mobile.html` — Token-authenticated mobile/LAN companion web UI (`/mobile`) with live SSE status, TTS voice toggle, quick actions, and file upload.
- `cli/electron/main.js` — Electron desktop tray app: auto-starts/reuses `dist/server.js`, grants mic & screen permissions, runs `whisper.cpp` voice transcription (`jarvis-transcribe-clip`) with switchable Whisper models, registers global hotkeys `Ctrl+Shift+Space` (listen) and `Ctrl+Shift+J` (Spotlight Quick Command Bar with Up/Down history, mic dictation & TTS playback), Launch at Windows Login toggle, polls tray notifications, and renders the frameless bottom-right **Mini HUD** (`ensureHudWindow`).
- `cli/electron/preload.js` — `window.jarvisTray` bridge (`setListening`, `setHudState`, `transcribeClip`, `listWhisperModels`, `setWhisperModel`, `onHotkeyListen`).
- `cli/test.js` — Node assertion test suite covering compiled modules and server/UI/Electron hooks.

### Persisted State Files (`cli/`)
- `cli/config.json` — Non-secret configuration: LM Studio endpoint, active/fast/heavy models, `reasoning_effort`, email host/port/user, Spotify client ID, Google OAuth client ID & calendar ID, `speech_length_scale`, `piper_voice`, `whisper_model`, `wake_word`, `proactive_alerts`, `persist_clipboard`, `voice_barge_in`, `telegram_allowed_chat_id`, `home_assistant_url`.
- `cli/config.secrets.json` *(gitignored)* — Secret credentials (`email_password`, `emails_passwords`, `spotify_client_secret`, `google_client_secret`, `calendar_ics_url`, `home_assistant_token`, `telegram_bot_token`, `mobile_access_token`), merged at runtime by `cli/configManager.ts`.
- `cli/jarvis_google_auth.json` *(gitignored)* — Google Calendar OAuth refresh/access tokens.
- `cli/jarvis_kb_folders.json` & `cli/jarvis_kb_index.json` *(gitignored)* — Local Knowledge Base (RAG) folders and chunked BM25 search index.
- `cli/jarvis_triggers.json` *(gitignored)* — Event-driven routine trigger rules (`schedule`, `battery_below`, `ram_above`, `app_launched`).
- `cli/jarvis_audit_log.json` *(gitignored)* — Last 200 executed tool audit entries (tool name, args, duration, outcome, replay input).
- `cli/jarvis_app_paths.json` — Learned application launch paths/URIs (including `"spotify": "spotify:"`).
- `cli/jarvis_calendar.json` — Local calendar events.
- `cli/jarvis_reminders.json` — One-shot timers and recurring daily reminders/skills.
- `cli/jarvis_todos.json` — Persistent todo items (`pending` / `completed`).
- `cli/jarvis_focus_stats.json` *(gitignored)* — Completed Focus/Pomodoro session count and total focus minutes.
- `cli/jarvis_clipboard_history.json` *(gitignored)* — Last 20 captured clipboard entries.
- `cli/jarvis_workspaces.json` — Saved workspace presets (`coding`, `study`, `chill`, custom).
- `cli/jarvis_routines.json` — Chained multi-step routines (`morning_start`, `night_mode`, `focus_time`, custom).
- `cli/jarvis_webhooks.json` — Saved custom webhook targets.
- `cli/jarvis_contacts.json` — Saved email contact aliases.
- `cli/jarvis_chats.json` *(gitignored)* — Multi-thread chat sessions (`activeId` + named threads), synced with `cli/jarvis_chat_history.json`.
- `cli/jarvis_skills.json`, `cli/jarvis_rules.json`, `cli/jarvis_action_memory.json`, `cli/jarvis_user_profile.json`, `cli/jarvis_ui_elements.json`, `cli/jarvis_playbooks.json` — Long-term memory, behavioral rules, custom skills, UI click coordinates, and per-app playbook preferences.

---

## 2. What Was Built Across Updates

1. **Spotify Playback & Liked Songs / Playlists Reliability**: Fixed Store Spotify URI launch, direct artist/track/random/suggested-songs playback, fuzzy playlist matching, and verified playback/track queue fallback for Liked Songs.
2. **Email & Browser Automation**: Added multi-account Gmail/Hotmail IMAP/SMTP read/draft/reply/send (with confirmation gating via `pendingConfirmation`), contact aliases, Playwright CDP browser tools (`browser_*`), and WinRT OCR bounding-box clicking (`click_element`).
3. **Fluent LM Studio Decisions & Streaming Voice Sync**: Added dual-model routing (`fast_model` / `heavy_model`), `reasoning_effort` support, `intent_route` JSON schema routing, multi-tool execution loops, SSE status/token/`audio_chunk` streaming, warm persistent Piper daemon, and synced print-while-speaking (`startSyncedPrint`).
4. **Productivity & System Control Expansion**:
   - **Calendar & Morning Briefing**: `calendar_add`, `calendar_today`, `.ics` feed support, and `morning_briefing` (time, weather, calendar, reminders, unread email summary).
   - **Voice Speed & Disk Caching**: Piper `--length_scale` support (default `0.90`) + SHA1 `.wav` phrase cache in `cli/public/audio/cache/` for responses `<= 120` chars.
   - **YouTube Controls**: Search & play videos, pause/play, skip ads, mute, fullscreen, next, and extract title/description/captions.
   - **PC Health, Power & Clipboard**: CPU/RAM/disk/battery telemetry, mute/lock/brightness/sleep/restart (sleep/restart require explicit user confirmation), screenshot-to-clipboard, and a 20-item clipboard history ring buffer.
   - **Local File & PDF/DOCX Q&A**: Search Desktop/Documents/Downloads and extract text from `.pdf`, `.docx`, text, markdown, JSON, CSV, and code files (via tool call or UI attach/drop).
   - **Workspace Modes & Smart Home**: Launch multi-app modes (`coding`, `study`, `chill`), snap windows left/right, and trigger custom HTTP webhooks or Home Assistant services.
   - **UI Settings, Custom Wake Word & Mini HUD**: In-app `⚙️ Settings` modal, live Electron Mini HUD pill, and proactive 10-minute calendar alerts plus low-battery / high-RAM alerts.
5. **Rich Cards, Focus/Routines, Transcripts, Triage & Hygiene**:
   - **Interactive Rich Chat Cards**: Inline Email Draft (Send/Cancel), PC Health (CPU/RAM meters), Spotify (Prev/Play-Pause/Next), and File Search (Read/Open Folder) cards in `#chat-log`.
   - **Full YouTube Transcripts**: Extracts timed-text `captionTracks` XML and falls back to YouTube's transcript panel via Playwright.
   - **Focus / Pomodoro & Chained Routines**: Timed focus/break blocks with live countdown pill + chained routines (`morning_start`, `night_mode`, `focus_time`).
   - **Email Triage & Attachment Q&A**: Groups unread mail (`triage_inbox`) and parses `.pdf`/`.docx`/text attachments inside `read_email`.
6. **Local RAG, Spotlight Bar, ICS RRULE, Per-App Audio, Triggers, Git Card & Remote Bridges**:
   - **Local Knowledge Base (RAG)**: `cli/knowledgeBase.ts` indexes PDF/DOCX/notes/code across configured folders and answers content queries (`search_knowledge_base`).
   - **Spotlight Quick Command Bar**: `Ctrl+Shift+J` opens a floating command bar in Electron without raising the main window.
   - **ICS Recurrence (`RRULE`), UTC & Export**: Expands `DAILY`/`WEEKLY`/`MONTHLY`/`YEARLY` recurring events, converts UTC `Z` timestamps to local time, and exports local events via `GET /api/calendar.ics`.
   - **Piper & Whisper Model Selectors**: Switch Piper `.onnx` voices and Whisper `.bin` models from `⚙️ Settings`.
   - **Per-App Volume & Process Termination**: CoreAudio per-app mute/volume (`app_volume`) and confirmation-gated `kill_process` + kill buttons on the PC Health card.
   - **Event-Driven Routine Triggers**: Automatic triggers (`schedule`, `battery_below`, `ram_above`, `app_launched`) evaluated in the 15s background loop.
   - **Git Status Card & Diff**: `git_status` inline card with changed files, **View Diff**, and **Run Tests**.
7. **Modularization, Safe Markdown, Browser Tabs, Hybrid RAG, Personas, Audit & Mobile Upgrades**:
   - Extracted `cli/piperTts.ts` & `cli/auditAndPersonas.ts` and consolidated the 15s telemetry check (`getFastTelemetrySnapshot`).
   - Replaced hardcoded `localhost:3000` URLs in `index.html`, added HTML-escaped Markdown + code copy buttons + gapless audio preloading + Mic/Speaker device selectors & VAD sensitivity slider.
   - Added `browser_tabs` multi-tab control, hybrid LM Studio `/v1/embeddings` + BM25 RAG, switchable Persona presets (`switch_persona`), RSS/Atom `news_digest` + briefing integration, Activity Audit Log (`/api/audit`), Spotlight history/mic/TTS + Windows auto-launch, and Mobile SSE/TTS/upload.
8. **Responsiveness, Cancellation, Typo-Tolerant Routing & UX Polish**:
   - Extracted `cli/devTools.ts` and `cli/memoryStore.ts` out of `cli/server.ts` (~600 lines trimmed).
   - Skipped redundant `getOpenWindows()` PowerShell spawns in `buildSystemPromptWithMemory()` when neither UI automation nor recent app focus applies, and updated tool hints for all newer tools.
   - Added Damerau-Levenshtein-1 typo-tolerant fallback inside `computeActiveToolGroups()`.
   - Threaded `AbortSignal` end-to-end (`lmStudioClient.ts`, `handleToolCalls`, `POST /api/chat/abort`), with UI Cancel button & `Escape` abort during generation.
   - Added live LM Studio status pill (`GET /api/status` `{ lmConnected, lmModel }`) & per-turn `timing` latency badges.
   - Added WebAudio wake-word chime (`playWakeChime`) + phonetic wake variants, `/` slash-command autocomplete menu in `#text-input`, and one-click **📅 Add to Calendar** cards on emails containing detected dates/times.
9. **Resilient Multi-Engine Web Search, Explicit Browser Targeting & LLM Self-Correction**:
   - Extracted `cli/webSearch.ts` (Google News RSS, DuckDuckGo HTML, Brave with 429 cooldown, off-topic-filtered Bing, and `extractKeyLinksFromHtml`), stopped opening background browser tabs during `web_search`, and tracked `lastPageLinks` for follow-ups.
   - Fixed `manage_applications` + `open_url` so specifying a browser (`chrome`, `firefox`, `edge`, `brave`) launches that exact browser binary (`openUrlInSpecificBrowser`) instead of the OS default browser.
   - Added **Self-Correction & Recovery Mode**: tracks `recentToolHistory` and triggers on failure/wrong-target feedback (`"that didn't work"`, `"you opened something else"`, `"thats not chrome"`, `"figure it out"`), expands diagnostic tool groups (`ui_automation`, `dev`, `web`), blocks blindly repeating the failed tool call, and bypasses `instantReturnTools` so the LLM reasons and verifies the fix.
10. **Reliability Hardening, Modularization, Diagnostics & Lint Cleanup**:
   - Extracted `cli/reliabilityHelpers.ts`, `cli/uiAutomation.ts`, and `cli/spotifyController.ts` out of `cli/server.ts` (~1,220+ lines trimmed).
   - Fixed empty/thought-only LLM misses (`"Operational, Sir."` fallback) with targeted one-shot tool/direct-answer retries and prevented failed turns from poisoning `chatHistory`; fixed `resolveSynthesisFallbackText` so short (`<= 50` char) tool outputs are never masked.
   - Replaced the single global `pendingConfirmation` slot with ID-keyed `PendingConfirmationQueue` (`confirmId` on email draft cards and `POST /api/confirm-pending`).
   - Serialized overlapping `/api/chat`, `/api/chats/:id/switch`, and `/api/clear` turns (`abortAndAwaitActiveChatTurn`), added `skipTts` support on `POST /api/chat`, and added live window context + automatic recovery screenshot attachment on `isRecoveryTurn` when `heavy_model` or Live Vision is active.
   - Added `GET /api/health` diagnostics + **🩺 System Diagnostics** panel in `⚙️ Settings`, and resolved all ESLint errors across `cli/*.ts` (`npm --prefix cli run lint` clean).
11. **Desktop App Navigation, WinRT OCR Fix & Resize-Aware UI Clicks**:
   - Added `detectTargetDesktopApp` (in `cli/reliabilityHelpers.ts`) + `navigate`/`stremio` routing so follow-ups like `"can you navigate stremio for me"` → `"home alone"` keep `ui_automation` active, bypass `manage_applications` instant-return when navigating inside an app, and avoid `web_search`.
   - Fixed WinRT OCR (`extractScreenText` in `cli/uiAutomation.ts`) by switching from `StorageFile.GetFileFromPathAsync` (which threw `Access is denied` / rejected `\\`) to `System.IO.File.OpenRead` + `AsRandomAccessStream` and casting `[double]` for `[Math]::Round`, and increased `capture_screen` OCR targets from 35 to 80 lines.
   - Made `adjustForWindowMovement` resize-aware (`windowW`/`windowH` tracking + `resized` flag) so maximized/resized apps re-verify via live WinRT OCR instead of clicking stale pre-resize coordinates, focused background target windows before OCR in `tryClickViaOcr`, filtered full-window `[Pane]`/`[Window]`/`[Document]` containers via `isLargeContainerElement` so generic app words never click the window center, gated streaming-addon/provider names (`torrentio`, `debridsearch`, etc.) and quality tokens (`1080p`, `4k`, etc.) in `scoreElementNameMatch`, guarded `ui_click`/`performMouseClick` against missing/non-numeric coordinates and loose substring hijacking when explicit coordinates are passed, prevented `"ok"`/`"yes"` action approvals (`isActionApprovalFollowUp`) from being silenced by `isCasualAcknowledgment`, added `escapeSendKeysText` for `ui_type`, blocked duplicate `ui_click`/`click_element` loops per turn, and stopped persisting transient result/poster labels to `cli/jarvis_ui_elements.json`.
12. **End-to-End `stremio_play` Playbook & Direct Natural-Language Routing**:
   - Created `cli/stremioController.ts` (`stremio_play` tool in `media` & `ui_automation` groups) and direct intent handling (`parseStremioIntent`) so explicit requests (`"can you play spiderman on streamio"`) and implicit quality/context requests (`"play spiderman 2003 in 4k"`, `"play spiderman 2003 in 1080p"` without mentioning Spotify/YouTube) deterministically launch/focus Stremio, click the search bar, search the normalized title (`spiderman` ↔ `Spider-Man`), open the matching movie/show, verify & retry opening the `"All"` dropdown until the preferred provider (`Torrentio RD`) is selected (filtering out stream-row labels so fallback matching never clicks a 4K card prematurely), and scroll until a real matching quality stream is found and clicked.
   - Added strict Torrentio quality-header gating (`Torrentio 4k`/`2160p` vs `Torrentio 1080p`/`720p`, including WinRT OCR `Torrenti04k` normalization and owning-card header scoping via `findOwningCardMinY` up to `240px` above so tall multi-line `4k` cards whose filenames mention `1080p` never match) so requesting `1080p` scrolls deeper (`9` notches, up to `16` scrolls default / `20` max) to `[RD+] Torrentio 1080p`, while requesting `4k` skips `Torrentio 1080p` entries mentioning `4K Remaster`.
   - Added trainable Stremio preferences (`cli/jarvis_playbooks.json`) updatable via chat (`"prefer 4k on stremio"`, `"always use torrentio rd on stremio"`).

---

## 3. All Registered Bot Tools (Grouped by `TOOL_GROUPS`)

| Group | Tools | What They Do |
|---|---|---|
| **email** | `check_emails`, `read_email`, `triage_inbox`, `draft_email`, `reply_email`, `send_email`, `manage_contacts` | Read Gmail/Hotmail/Outlook inboxes + PDF/DOCX attachments, triage unread mail, draft & confirm outgoing mail, save contact nicknames |
| **browser** | `browser_open`, `browser_read`, `browser_click`, `browser_type`, `browser_key`, `browser_tabs` | Interactive Playwright control of open Chrome/Edge pages & tabs (`list`, `switch`, `new`, `close`) |
| **spotify** | `spotify_play`, `spotify_control`, `list_spotify_playlists`, `set_volume`, `app_volume` | Play tracks/artists/liked songs/playlists/suggested/random music, control playback, Windows master & per-app volume |
| **media** | `youtube_play`, `youtube_control`, `youtube_summarize`, `stremio_play` | Search & play YouTube videos, skip ads/pause/mute/fullscreen/next, extract full transcripts & captions, and automate Stremio movie/stream playback |
| **web** | `read_web_page`, `open_url`, `news_digest`, `web_search` *(always-on)* | Search the web, open numbered results, extract active browser article text, fetch RSS/Atom news digest |
| **ui_automation** | `click_element`, `ui_click`, `ui_type`, `list_windows`, `inspect_ui_elements`, `focus_window`, `send_hotkey`, `scroll`, `capture_screen`, `recall_recent_input` | Live screen capture/OCR, OS UI Automation clicking/typing, scrolling, hotkeys, teach-by-watching |
| **productivity** | `set_reminder`, `list_reminders`, `cancel_reminder`, `read_clipboard`, `write_clipboard`, `clipboard_history`, `calendar_add`, `calendar_today`, `calendar_upcoming`, `calendar_delete`, `manage_todos`, `focus_timer`, `morning_briefing`, `search_knowledge_base`, `manage_triggers`, `news_digest` | Timers & daily recurring skills, persistent clipboard history, calendar CRUD + 7-day view, todos, Pomodoro focus timer, morning briefing, hybrid RAG search, automation triggers, RSS digest |
| **system** | `pc_health`, `power_control`, `kill_process`, `app_volume`, `screenshot_to_clipboard`, `search_user_files`, `read_user_file`, `search_knowledge_base`, `workspace_mode`, `run_routine`, `manage_triggers`, `trigger_webhook` | PC stats, power/brightness & process termination (confirmed), per-app audio, clipboard snaps, PDF/DOCX/file search & RAG Q&A, workspace snapping, chained routines, event triggers, webhooks/Home Assistant |
| **memory** | `remember_fact`, `recall_fact`, `learn_rule`, `forget_memory`, `learn_skill`, `run_skill`, `switch_persona` | Persistent facts, user preferences, behavioral rules, multi-step macros, and response personas |
| **dev** | `view_file`, `write_to_file`, `replace_file_content`, `run_command`, `grep_search`, `find_by_name`, `list_dir`, `git_status`, `git_diff` | Read/search/edit workspace code, inspect Git branch/status/diff, and run shell commands (dangerous commands require confirmation) |
| **models** | `list_models`, `switch_model`, `switch_persona` | Inspect/switch active LM Studio models and JARVIS persona |
| **always-on** | `web_search`, `manage_applications`, `get_system_info` | General web search, launching/learning Windows apps, world time & date |

---

## 4. Direct Voice & UI Shortcuts

- **Direct fast-paths in `/api/chat`**:
  - `"morning briefing"` / `"good morning"` -> runs `buildMorningBriefing` immediately
  - `"triage my inbox"` / `"inbox digest"` -> runs `triageInbox` immediately
  - `"screenshot to clipboard"` / `"take a screenshot to clipboard"` -> snaps screen and copies PNG to clipboard
  - `"coding mode"` / `"study mode"` / `"chill mode"` -> launches preset apps, snaps windows, sets volume & music
  - `"night mode"` / `"morning routine"` / `"focus time"` / `"run routine <name>"` -> runs chained multi-step routines
  - `"start a 25 minute focus session"` / `"pomodoro"` / `"stop focus"` / `"focus status"` -> manages Pomodoro focus timer
  - `"explain what I copied"` / `"summarize my clipboard"` -> injects latest clipboard snapshot into prompt context
  - `"search my notes for <query>"` / `"search my documents for <query>"` -> searches local Knowledge Base (RAG)
  - `"switch to <name> persona"` / `"news briefing"` / `"rss digest"` -> switches persona or fetches RSS digest
  - `"git status"` -> returns repo status + inline Git card
  - `"mute <app>"` / `"unmute <app>"` / `"set <app> volume to <N>"` -> CoreAudio per-app audio control
  - `"random"` / `"play liked songs"` / `"play suggested songs"` / `"list my playlists"` -> fast Spotify control
  - `"remind me in <N> minutes to ..."` / `"list reminders"` / `"cancel reminder ..."`
  - `"list models"` / `"switch model to <name>"`
  - `"yes"` / `"confirm"` / `"cancel"` -> approves or aborts pending email drafts, dangerous shell commands, process kills, or `sleep`/`restart`
  - `"turn on/off conversation mode"`, `"turn on/off recording"`, `"watch me ..."`, `"clear chat"`
- **UI & Tray Controls**:
  - `Ctrl+Shift+Space` (global) — Summon JARVIS listening anywhere (interrupts TTS if speaking; shows Mini HUD when main window is hidden).
  - `Ctrl+Shift+J` (global) — Toggle Spotlight Quick Command Bar.
  - `Escape` — Interrupt speaking and immediately switch to listening (`COMMAND` mode).
  - `Space` (when no input/select is focused) — Toggle listening or pause/resume audio playback.
  - Top bar **Chat Thread Switcher / `+` / `⬇️`**, **📅 Schedule** (upcoming calendar, todos, reminders, Pomodoro timer), **📋 Clipboard** (filter, copy, or ask JARVIS to explain), **📚 Notes/KB** (local RAG search/folders), **⚡ Triggers**, and **🧠 Brain**.
  - `📎` button or drag-and-drop onto `#chat-log` — Upload PDF/DOCX/text/code files directly into prompt context.
  - `⚙️ Settings` — Edit custom wake word, Piper voice & pacing (`speech_length_scale`), Whisper STT model, `fast_model`, `heavy_model`, `reasoning_effort`, `calendar_ics_url`, Home Assistant URL/token, proactive alerts, clipboard persistence, voice barge-in, Telegram bridge, and Mobile LAN access token.

---

## 5. HTTP API Routes (`cli/server.ts`)

- `POST /api/chat` — Main chat/tool/voice endpoint (supports optional `skipTts`; returns `{ text, audioUrl, cards, timing, ... }`)
- `POST /api/chat/abort` — Cancel the currently in-flight LLM / tool generation turn
- `GET /api/status` — Discovery, watcher, pending-confirmation queue (`hasPendingConfirmation`, `pendingConfirmationsCount`), and live LM Studio connection/model status (`lmConnected`, `lmModel`)
- `GET /api/health` — Full integration diagnostics for LM Studio, Piper TTS, Whisper STT, Spotify OAuth, Google Calendar OAuth, Email accounts, and Home Assistant
- `GET /api/events` — SSE stream (`status`, `tool`, `token`, `audio_chunk`, `notification`, `done`)
- `GET /api/settings`, `POST /api/settings` — Read/update persisted configuration
- `POST /api/upload-context` — Extract and load uploaded text/base64 `.pdf`/`.docx` document context
- `GET /api/models`, `POST /api/models/switch` — LM Studio model list & hot-swap
- `GET /api/reminders`, `POST /api/reminders`, `DELETE /api/reminders/:target` — Reminder management
- `GET /api/watchers`, `POST /api/watchers` — Email alert watcher toggle
- `GET /api/notifications` — Unread background alerts (polled by Electron tray)
- `GET /api/brain`, `POST /api/brain/add`, `DELETE /api/brain/:type/:id` — Memory/skills/rules inspector
- `POST /api/clear`, `POST /api/live-frame`, `POST /api/input-recording/*`, `GET /spotify/login`, `GET /spotify/callback`, `POST /api/spotify/quick`
- `GET /google/login`, `GET /google/callback`, `POST /api/google/disconnect` — Two-way Google Calendar OAuth2 integration
- `GET /api/chats`, `POST /api/chats`, `POST /api/chats/:id/switch`, `DELETE /api/chats/:id`, `GET /api/chats/:id/export` — Multi-thread sessions & Markdown export
- `GET /api/schedule`, `POST /api/calendar`, `DELETE /api/calendar/:target`, `POST /api/todos`, `PATCH /api/todos/:target`, `DELETE /api/todos/:target` — Calendar & todo CRUD
- `GET /api/focus`, `POST /api/focus/start`, `POST /api/focus/stop` — Focus / Pomodoro timer
- `GET /api/clipboard`, `POST /api/clipboard/restore`, `DELETE /api/clipboard` — Clipboard history search & restore
- `POST /api/confirm-pending`, `POST /api/open-path` — Card confirmation & Explorer reveal
- `GET /api/calendar.ics` — Export local calendar events as `.ics` feed
- `GET /api/knowledge`, `POST /api/knowledge/index`, `POST/DELETE /api/knowledge/folder`, `GET /api/knowledge/search` — Local RAG index & search
- `GET /api/triggers`, `POST /api/triggers`, `DELETE /api/triggers/:target` — Event-driven routine triggers
- `POST /api/process/kill`, `POST /api/git/diff` — Confirmation-gated process termination & Git diff preview
- `GET /mobile`, `POST /api/settings/generate-mobile-token` — Token-authenticated mobile/LAN companion UI
- `GET /api/audit`, `DELETE /api/audit`, `GET /api/personas` — Activity Audit Log & Persona presets

---

## 6. Build, Test & Run Commands

```powershell
# Compile TypeScript -> cli/dist/
npm --prefix cli run build

# Run ESLint across cli/*.ts
npm --prefix cli run lint

# Run unit test suite (currently 24 tests in cli/test.js)
npm --prefix cli test

# Start headless web server on http://localhost:3000
npm --prefix cli run web

# Start Electron tray app + Mini HUD + Whisper voice capture
npm --prefix cli run tray
```
