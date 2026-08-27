# JARVIS Project Status, Architecture & Troubleshooting Handover

> **Date:** August 27, 2026  
> **Workspace:** d:\Ai\test\vs  
> **Primary Components:** cli/server.ts, cli/public/index.html, cli/config.json

---

## 1. System Overview & Architecture

JARVIS is a local AI desktop assistant designed to operate with local LLM engines (e.g., LM Studio running prism-ml/bonsai-27b or Gemma 4 at http://localhost:1234/v1/chat/completions). It features real-time screen analysis, voice interaction via the browser Web Speech API, local Piper TTS speech generation, and native Windows desktop automation tools.

### Core Stack:
- **Backend (cli/server.ts)**: Node.js + TypeScript + Express + WebSocket server (ws). Handles tool definitions, LLM completion proxying, tool call execution, screen OCR (WinRT OCR), app control, memory persistence, and Spotify CLI integration.
- **Frontend UI (cli/public/index.html)**: Served at http://localhost:3000. Features an Arc Reactor visualizer, draggable/minimizable Live Vision PIP feed, Web Speech API microphone input with WebRTC DSP audio filtering, and Piper TTS audio playback.
- **Memory Subsystem**:
  - cli/jarvis_user_profile.json: User profile and explicitly saved favorite playlists.
  - cli/jarvis_action_memory.json: Implicitly learned facts and user preferences.
  - cli/jarvis_skills.json: Macro skills learned from user instructions.
- **Spotify Integration**: Integrates with Spotify Client Credentials API for search and metadata, and scrapes https://open.spotify.com/embed/playlist/{id} for playlist track lists without requiring user OAuth tokens.

---

## 2. Issues Encountered & Current Status

### 🚨 Problem 1: Spotify Playlist & Audio Playback Switching on Windows

#### Symptoms:
- When a song is already playing, and the user asks to switch playlists (e.g., *"play random coding music"*, *"play lofi"*), JARVIS reports that the playlist is playing, but Spotify either:
  1. Opens the playlist view visually, but **continues playing the old track / album** (e.g. *"Melody Mountain"*, *"My Favorite Part"*).
  2. Pauses the music instead of switching.
  3. Opens a single track without loading the full playlist queue.
  4. Reopens Spotify to its previous session state.

#### Root Cause Analysis:
1. **Windows Spotify CEF Single-Instance Behavior**:
   - Spotify on Windows runs a single-instance Chromium Embedded Framework (CEF) process.
   - When a song is actively streaming, passing Spotify.exe --uri=spotify:track:ID or Start-Process 'spotify:track:ID' to the running instance sends an IPC message that Spotify's UI interprets as a **page navigation** rather than an **audio takeover** command.
   - Adding ?context=spotify:playlist:ID makes Spotify treat the command strictly as a playlist view navigation, leaving the background audio thread streaming the old track.
2. **Race Conditions on Kill-and-Relaunch**:
   - If Spotify is killed via Stop-Process -Name Spotify -Force and relaunched too quickly (<800ms), Spotify's lockfiles and background CEF subprocesses haven't fully terminated. When relaunched, Spotify restores its previous session queue instead of loading the new URI.
   - Using the Windows protocol handler (Start-Process 'spotify:track:ID') immediately after a process kill can lose the target URI during Spotify's initialization phase.

#### Fixes Implemented in cli/server.ts:
- **Embed Scraper**: getPlaylistTracksViaEmbed(playlistId) fetches the tracklist from open.spotify.com/embed/playlist/{id} so we obtain Track #1 ID.
- **Kill-and-Relaunch with Executable Path & Extended Delay**:
  - Added process cleanup with Stop-Process -Name Spotify -Force.
  - Added 1200ms sleep for complete lockfile cleanup.
  - Passes arguments directly via Spotify.exe --uri=....

---

### 🚨 Problem 2: Voice Recognition Premature Cut-Off & Misheard Words

#### Symptoms:
- Multi-word commands like *"Play random coding music"* were getting chopped off after the first word (sending only [Input]: play).
- Technical words and slang were misrecognized by the browser speech recognizer (e.g. *"violating"* instead of *"vibe coding"*, *"is not vibing"* instead of *"it's not vibing"*).

#### Root Cause Analysis:
- The Web Speech API (webkitSpeechRecognition) emits intermediate chunks with isFinal: true for individual words or phrases before the user finishes speaking.
- The web page was immediately dispatching the request to the server on the very first isFinal event.
- The raw browser microphone stream was capturing fan noise and room reverb, degrading consonant transcription accuracy.

#### Fixes Implemented in cli/public/index.html:
1. **WebRTC Hardware DSP Audio Filter**:
   - Primed the microphone with `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })`.
2. **Trailing Debounce Window**:
   - WAKE and COMMAND modes now use a **1500ms trailing debounce timer** on isFinal events and **2500ms** on interim events.
   - Any new syllables spoken within the window cancel the timer and append to the full transcript, preventing sentences from being cut off.
3. **Phonetic Sanitization Layer (cleanSpeechTranscript)**:
   - Maps acoustic misrecognitions (`violating` -> `vibing`, `violating playlist` -> `vibe coding playlist`, you didn't do any -> you didn't do anything, etc.).

---

### 🚨 Problem 3: Model Action Hallucination vs. Tool Call Generation

#### Symptoms:
- When the user said *"It's not playing vibe coding"* or *"You didn't do anything"*, the local LLM output text promising action (*"Understood, Sir. Let me switch you to your actual vibe-coding playlist now."*) but emitted **zero tool calls**, leaving Spotify untouched.
- When the user said *"is not vibing"*, the model called spotify_control(action="pause") instead of switching the music.
- When the user said *"Look at my screen. My favorite part is playing"*, implicit memory captured "My favorite part is playing" as a permanent user preference.

#### Fixes Implemented:
1. **System Prompt Directives (cli/config.json)**:
   - Enforced **Action Over Words**: Mandates emitting tool calls whenever an action is promised.
   - Enforced **Dissatisfaction Directives**: Instructs the model to call spotify_play with a new genre or spotify_control(action="next") when the user expresses dissatisfaction.
2. **Memory Purge & Learning Filters (cli/server.ts)**:
   - Purged stale/corrupted entries in jarvis_action_memory.json.
   - Updated preference regex in server.ts to ignore sentences describing playback/screen states (playing, paused, on screen, etc.).

---

### 🚨 Problem 4: Query Parsing & Dynamic Genre Rotation

#### Symptoms:
- Queries like *"random coding music"* failed the strict exact-match regex (/^(?:random|random playlist)$/i), falling back to a literal Spotify search for "random coding music", which returned the exact same playlist every time.

#### Fixes Implemented in cli/server.ts:
- Replaced strict regex with broad detection (/\brandom\b/i.test(requestedQuery)).
- Added contextual genre pools (codingGenres, chillGenres, energyGenres) based on keywords in the query.
- Excluded the lastPlayedPlaylist.genre from the selection pool to guarantee that every random request plays a distinct playlist.

---

## 3. Key Files & Line Reference

| File Path | Description | Key Functions / Sections |
|---|---|---|
| d:\Ai\test\vs\cli\server.ts | Core backend server & tool handlers | executeSpotifyPlay()<br>executeSpotifyControl()<br>getPlaylistTracksViaEmbed()<br>processConversationalLearning()<br>extractScreenText() (WinRT OCR) |
| d:\Ai\test\vs\cli\public\index.html | Web UI, Speech Recognition, Live PIP | cleanSpeechTranscript()<br>initSpeechRecognition()<br>#live-vision-pip styles & drag handlers |
| d:\Ai\test\vs\cli\config.json | Model configuration & system prompt | system_prompt, Spotify API credentials, LLM endpoint |
| d:\Ai\test\vs\cli\jarvis_action_memory.json | Long-term memory store | Action outcomes and learned facts |
| d:\Ai\test\vs\cli\jarvis_user_profile.json | User profile & saved playlists | `favorite_playlists`, user preferences |

---

## 4. Recommended Next Steps for Future Iterations

1. **Spotify Windows Direct Web API / Local Device Control**:
   - If Desktop CLI process management remains finicky on certain Windows builds, consider integrating the user's Spotify OAuth token (/v1/me/player/play with context_uri), which controls the desktop client seamlessly without touching OS process states.
2. **Alternative Spotify Windows Automation**:
   - If keeping client-credentials-only (no user login required), evaluate Windows UI Automation (UIAutomation / WScript.Shell) to focus the Spotify window and trigger the active Play button or search bar directly.
3. **Voice UI Feedback**:
   - The UI status bar currently shows HEARD: "..." with live interim transcription. Keeping the 1500ms trailing debounce ensures long spoken requests are captured cleanly.
