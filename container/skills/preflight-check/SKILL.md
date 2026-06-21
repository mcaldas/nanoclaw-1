---
name: preflight-check
description: Full real end-to-end self-test of the agent runtime — binaries, mounts, OneCLI connectors (live auth calls), MCP tools, and scheduled tasks. Use when the user asks for a "preflight", "preflight check", "system check", "full self test", "e2e check", or after a migration/deploy/restart to confirm everything actually works.
---

# /preflight — Full End-to-End Self-Test

This is the **deep** health check. Unlike `/status` (a quick read-only snapshot),
preflight makes **real** calls: it executes binaries, writes to mounts, and hits
each connector over the network through the OneCLI proxy so a green result means
the capability *actually works right now* — not just "configured".

Run this after any migration, image rebuild, container restart, or when the user
suspects something is broken.

## How to run it

1. **Run the deterministic probes** (binaries, mounts, OneCLI proxy, live connectors):

   ```bash
   bash "$CLAUDE_SKILL_DIR/preflight.sh"
   ```

   (If `$CLAUDE_SKILL_DIR` is unset, the script is at
   `~/.claude/skills/preflight-check/preflight.sh` or under the mounted skills dir.)

2. **Enumerate, then test EVERY skill** (not a subset). The script lists all
   mounted skills and flags any not in its `KNOWN_TESTED` set. Run the matching
   test for each. Functional skills get a **real exercise**; instruction-only
   skills get a presence/load check. Side-effecting tests (poll, reaction, card,
   message) go to the **current chat** (the person who ran /preflight) — never to
   family/group chats.

   | Skill | Type | Test | Pass = |
   |---|---|---|---|
   | agent-browser | functional | screenshot/read example.com | heading returned |
   | media-generator (image) | functional | generate a tiny test image (Gemini) | file created |
   | media-generator (video/Veo) | functional (slow/costly) | generate a 2–4s Veo clip **only when asked for a full run** | `.mp4` created; otherwise verify `generativelanguage` reachable |
   | voice (TTS) | functional | synthesize a 1-word clip (Azure) | `.ogg` created |
   | pdf-reader | functional | `pdftotext` a tiny test PDF | text extracted |
   | travel-planner | functional | run a planner script (needs python3) | runs, no ImportError |
   | shopping | functional | Wolt product search + `todo_lists` | results + lists |
   | deep-research | functional | 1 small web search query | sources returned |
   | polls | functional | `send_poll` to **current chat** | poll appears |
   | reactions | functional | `add_reaction` to the trigger message | reaction appears |
   | vercel-cli | functional | `vercel whoami` (needs GitHub/Vercel auth) | account or clear auth error |
   | frontend-engineer | functional (heavy) | scaffold check only unless asked | tooling present |
   | onecli-gateway | infra | covered by script connector probes | proxy 200s |
   | status | instr/lite | run `/status` | report renders |
   | capabilities | instruction | file loads | present |
   | self-customize | instruction | file loads | present |
   | welcome | instruction | file loads | present |
   | whatsapp-formatting | instruction | file loads | present |
   | slack-formatting | instruction | file loads (only if Slack wired) | present |

3. **Enumerate, then test EVERY MCP tool.** List your available `mcp__*` tools
   and check each against this matrix. **Flag any `mcp__*` tool not covered, and
   any tool a task/skill references but that is NOT available** (e.g. a task using
   `mcp__parallel-search__*` when parallel-search isn't wired).

   | MCP server / tool | Test | Pass = |
   |---|---|---|
   | `nanoclaw` send_message | send to current chat | appears |
   | `nanoclaw` send_poll / send_file / edit_message / add_reaction | exercise to current chat | each works |
   | `nanoclaw` list_tasks | list | recurring tasks present (Iran news, check-ins, Pikud HaOref) |
   | `nanoclaw` schedule_task → cancel_task | schedule a throwaway +1h task, then cancel | created then cancelled (no message sent) |
   | `nanoclaw` todo_lists / todo_list | MS Graph via mounted token | lists returned |
   | `nanoclaw` analyze_video | analyze a short public video | description returned |
   | `nanoclaw` ask_user_question / send_card | render to current chat | renders |
   | `nanoclaw` create_agent / install_packages / add_mcp_server | **presence only** — do NOT execute (admin/destructive) | tool listed |
   | `airbnb` (if wired) | search a city | listings |
   | `parallel-search` (if wired) | web_search_preview | results |
   | `gmail` / `gcal` (if wired) | list 1 item | returns or clear auth error |

4. **Compile ONE report** grouped ✅ working / ❌ broken / ⚠️ degraded / ❓ untested.
   For each ❌ give the exact symptom (HTTP code, missing binary, "MCP not wired")
   and the concrete fix. Evidence-first: never call something broken without the
   failing output, never call it working without having actually exercised it.

## Host-layer (you can't test this from inside the container)

Some capabilities run in the **host** process, not the container, so this skill
can't exercise them. Flag them and tell the operator to run the host check:

| Host capability | How it works | Verify |
|---|---|---|
| **Voice-note transcription** | host transcodes the note with **`ffmpeg`** then sends to **Azure** (`src/voice-transcribe.ts`) — also identifies the speaker | host has `ffmpeg` + `AZURE_OPENAI_*` in `.env`; end-to-end: send a voice note, Echo replies to its content |
| WhatsApp connectivity | host Baileys adapter | `Connected to WhatsApp` in host log, no conflict |
| Scheduled-task engine | host sweep | pending recurring tasks exist |
| OneCLI gateway | host docker | gateway reachable |

The operator runs these with **`bash scripts/host-preflight.sh`** on the VM host.
Report transcription/WhatsApp/schedule status from that, or note "host check not run".

## What the script covers vs. what you must check

- **Script (`preflight.sh`)** — binaries, mounts, OneCLI proxy, **live connector
  calls** (Google AI, Gmail, GCal, GitHub, Parallel, Azure-if-set), and a
  **skill inventory + coverage check** (flags any mounted skill with no matrix entry).
- **You (agent)** — every skill's functional exercise (step 2) and every
  `mcp__*` tool (step 3), plus the MCP coverage check (referenced-but-missing).

## ⚠️ Maintenance rule — keep this skill complete

**Whenever a new skill, MCP server, connector, or system binary is added, you
MUST update preflight so it stays a true full-system test:**

1. Add the binary to the `BINARIES` table in `preflight.sh` (with which skill needs it).
2. Add the connector to the `CONNECTORS` table in `preflight.sh` (with a cheap real endpoint).
3. Add a tool-layer row to the table in step 2 above if it needs an MCP/tool call.
4. Note the new skill in the project `container/CLAUDE.md` skills list.

A preflight that doesn't test a capability gives false confidence. The skill is
only as good as it is current — treat updating it as part of "done" for any new
capability.
