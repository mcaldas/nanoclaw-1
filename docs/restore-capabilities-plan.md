# Plan: Restore v1 capability parity on v2

Goal: bring the Caldas/Echo agent back to full v1 capability. All 9 v1 container skills
migrated as files; several are broken because they call v2 tools/creds/IPC that changed.
This plan restores each, sequenced by value vs effort.

Key adapter fact (verified): `buildMediaMessage` in `src/channels/whatsapp.ts` already sends
**images, videos, and audio** as proper media based on file extension. So media/voice delivery
needs little-to-no adapter work — mostly skill edits + credentials.

---

## Phase 0 — Credential foundation (OneCLI vault)  ★ prerequisite for media/voice/search/shopping

v2 only injects credentials the OneCLI vault holds (HTTPS-proxy injection). Migrate the
container-facing keys from `.env` → vault, each with the **correct per-service injection**:

| `.env` key | Service | Host pattern | Injection |
|---|---|---|---|
| `GOOGLE_AIS_API_KEY` | Gemini / Veo (media-generator) | `generativelanguage.googleapis.com` (+ `aiplatform.googleapis.com` for Veo) | `x-goog-api-key` header or `?key=` |
| `ELEVENLABS_API_KEY` | TTS (voice) | `api.elevenlabs.io` | `xi-api-key` header |
| `OPENAI_API_KEY` / `AZURE_OPENAI_*` | OpenAI/Azure | `api.openai.com` / azure endpoint | bearer / `api-key` |
| `PARALLEL_API_KEY` | search | `api.parallel.ai` | `x-api-key`/bearer |
| `BRIGHTDATA_API_TOKEN` | scraping | brightdata host | bearer |
| `MS_TODO_*` | MS To-Do (shopping) | `graph.microsoft.com` | OAuth refresh |

Tasks: create secrets → set `injectionConfig` per service (likely via OneCLI web UI at
`127.0.0.1:10254` — CLI injection config is limited) → assign to the agent / set secret-mode →
**verify** with a real outbound call from inside a container.
Unknowns to resolve: (a) whether `@google/genai` SDK honors `HTTPS_PROXY` (Node undici needs an
explicit proxy agent / `SSL_CERT_FILE`); (b) MS Graph OAuth refresh via OneCLI.
Effort: ~half-day (fiddly, per-service). Keep `.env` keys until each vault path is verified.

## Phase 1 — Quick skill fixes  (no platform code, ~30 min)

- **reactions**: SKILL.md calls `react_to_message` → rename to **`add_reaction`** (tool exists).
- **status**: replace v1 IPC usage with MCP tools (`list_tasks`, etc.).

## Phase 2 — Media generation (Gemini images + Veo video)  ★ HIGH value / LOW effort

Depends on Phase 0 (Google key).
- Edit `media-generator` skill: stop reading `/tmp/.google_api_key` — either use an OneCLI
  **managed-file stub** at that path, or a dummy key + rely on proxy injection.
- Replace `send_image`/`send_video` with **`send_file`** (adapter already renders image/video
  inline — no adapter change).
- Verify: generate an image and a video end-to-end and deliver to a DM.
Effort: ~1–2 h.

## Phase 3 — Voice notes  (MEDIUM)

Depends on Phase 0 (ElevenLabs).
- Agent generates TTS audio in-container (ElevenLabs via OneCLI proxy) → `.ogg/.opus`.
- Adapter: add `ptt: true` for audio in `buildMediaMessage` (or a dedicated voice path) so it
  renders as a **voice note**, not a music attachment. Small change.
- Optional: a `voice-reply` skill (TTS → send_file) and/or a `send_voice` convenience tool.
- Verify: voice note plays in WhatsApp; agent replies with voice when user sends voice.
Effort: ~half-day.

## Phase 4 — Polls  (MEDIUM-HIGH, new platform feature)

v2 has no poll tool/delivery.
- Add `send_poll` MCP tool (`container/agent-runner/src/mcp-tools/`) + outbound `poll` kind.
- Adapter: send Baileys poll message; handle inbound **poll-vote** receipts (the polls skill
  reacts to votes — needs the vote callback wired like v1).
- Verify: poll renders, votes captured and surfaced to the agent.
Effort: ~half-day.

## Phase 5 — Shopping / To-Do (Shufersal/Wolt)  (HIGH effort)

- Build `todo_list` / `todo_complete` / `todo_update` MCP tools backed by **MS To-Do (Graph API)**
  via OneCLI OAuth (`MS_TODO_*`). Shufersal/Wolt research already works via `agent-browser`.
- Verify: list/complete/update round-trips against the real "Shufersal" To-Do list.
Effort: ~1 day (OAuth + new tools).

---

## Cross-cutting
- Push reusable adapter/tool changes (and the earlier shutdown-auth fix + rc13 bump) **upstream**
  to the `channels` branch so they survive future updates.
- Each phase is independently testable; verify in a DM (not the LID group — see known issue).
- Don't delete `.env` creds until the vault path for that service is proven end-to-end.

## Recommended order
**0 → 1 → 2** first (foundation + quick wins + heavy-use media). Then **3 (voice)**, **4 (polls)**,
**5 (shopping)** by priority. Rough total: a few focused sessions.

## ⚠️ Migration bug found: stale skill copies shadow canonical skills

The migration **copied v1-era skill dirs into every group's
`data/v2-sessions/<group>/.claude-shared/skills/`** as real directories instead of symlinks to
`/app/skills` (the live `container/skills/`). Result: every agent ran **stale copies**, so edits
to `container/skills/*` had no effect, and v1-isms (`/tmp/.google_api_key`, `/workspace/project`,
`react_to_message`) persisted. Newer v2-only skills were correctly symlinked; the 9 migrated ones
were not.

**Fix applied (2026-06-04):** converted all 44 copied skill dirs (9 skills × 5 groups) to symlinks
→ `/app/skills/<name>`; originals backed up to `data/.migration-skill-copies-backup/`. Now all
agents use canonical skills + the v2 fixes.

**Upstream follow-up:** `migrate-v2.sh` should symlink (not copy) skills, and/or container-runner's
`syncSkillSymlinks` should replace stale non-symlink skill dirs.

## Self-test harness (cli channel)

A `cli/local` messaging group is wired to the `main` agent. `scripts/_clitest.py "<prompt>"` sends a
prompt through the **real OneCLI-wired pipeline** (use `to`+`reply_to`=cli/local to keep replies off
WhatsApp) — used to verify media-gen end-to-end (Gemini 200 via OneCLI, image delivered). Unlike
`claw` (which uses `.env`), this exercises the actual OneCLI injection path.

## Verified (2026-06-04)

- **media-generator: WORKING** — Gemini 3.1 image generated; OneCLI injected `x-goog-api-key`
  (`status=200 injections_applied=1`); delivered via `send_file` (fileCount=1).

## Status legend (current)
✅ working: agent-browser, pdf-reader, capabilities, slack-formatting(unused)
⚠️ easy fix: reactions, status
❌ needs work: media-generator (P2), voice (P3), polls (P4), shopping (P5)
