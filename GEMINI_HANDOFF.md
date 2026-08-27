# Gemini Handoff - JARVIS Memory + Tool Call Fixes

Date: 2026-08-24
Workspace: d:\Ai\test\vs

## Goal We Were Working On
Make JARVIS reliably remember successful actions when user says things like:
- "remember what you did"
- "show action memory"
- "do that again"

Main scenario:
1. User asks weather/play song
2. JARVIS does correct action (tool execution)
3. User says "remember what you did"
4. JARVIS saves successful action and can replay it later

## Core Problem Observed
User repeatedly got:
- "Executed remember_fact."

And LM Studio logs showed payload failures:
- "Invalid 'messages' in payload"

## Root Causes Found
1. `remember_fact`/`recall_fact` were not fully wired in the web backend flow.
2. Synthetic text-based tool calls were sent without required `type: "function"` shape in some paths.
3. Repeated false positives from building the wrong project:
   - Root `npm run build` compiles VS Code extension (`src -> out`)
   - It does **not** compile `cli/server.ts` into `cli/dist/server.js`

## Files Changed
- d:\Ai\test\vs\cli\server.ts
- d:\Ai\test\vs\cli\jarvis-cli.ts

## Key Changes Applied (server.ts)
1. Added `remember_fact` + `recall_fact` tool definitions.
2. Added memory helpers and persistence using:
   - `jarvis_action_memory.json`
3. Added deterministic memory command handling before LLM call:
   - remember/recall/replay phrases.
4. Added execution routes:
   - `executeRememberFact(args)`
   - `executeRecallFact(args)`
5. Captured last successful tool run into `lastSuccessfulAction`.
6. Normalized `tool_calls` payload before follow-up LLM request so each tool call includes:
   - `id`
   - `type: "function"`
   - `function: { name, arguments }`

## Why It Still Looked Broken In Some Runs
The running web process was still using stale `cli/dist/server.js` from an earlier compile.

## Correct Build/Run Commands (Important)
Run from `cli` folder, not repo root:

```powershell
cd D:\Ai\test\vs\cli
npm run build
npm run web
```

If port is stuck:

```powershell
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"
```

## Verification Checklist
After starting web server:
1. `Play California love`
2. `remember what you did`
   - Expected: explicit save confirmation (not "Executed remember_fact.")
3. `show action memory`
   - Expected: list includes spotify_play action
4. `do that again`
   - Expected: replays remembered action

## Known Environment Quirk
Terminal commands were sometimes prefixed with a control character (`^U` / `0x15`), causing malformed command execution in some sessions.

## Immediate Next Step For Gemini
1. Confirm `cli/dist/server.js` contains `remember_fact` and normalization logic.
2. Run API-level smoke test against `http://localhost:3000/api/chat` for the 4-step checklist.
3. If still failing, log raw inbound/outbound payload for the follow-up LLM call in `handleToolCalls` to catch final schema mismatch.
