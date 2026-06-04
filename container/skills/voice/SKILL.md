---
name: voice
description: Reply with a voice note (text-to-speech). Use when the user sends you a voice message, asks for a voice/audio reply ("mandame un audio", "send a voice note"), or when a short spoken reply feels natural. Keep voice replies short and conversational.
---

# Voice notes (TTS)

Turn text into a WhatsApp voice note via Azure OpenAI (`gpt-audio-mini`, voice `nova`, Opus).
The Azure credential is injected by the OneCLI gateway (`api-key` header) — you never handle it.

## When to use

- **Always** reply with voice when the user sent you a voice message.
- When the user explicitly asks ("send me a voice note", "mandame un audio").
- For short, warm, conversational replies where voice feels natural.

Keep it short (1–3 sentences), natural, no markdown/bullets/links — it's spoken aloud.
For long or structured content (lists, code, links), use a normal text message instead.

## How to send a voice note

1. Generate the audio with this script (pass your reply text as the argument). It saves an
   `.ogg` (Opus) file to `/workspace/agent/` and prints the path:

```bash
node -e '
const fs = require("fs");
const text = process.argv[1];
(async () => {
  const res = await fetch(
    "https://mathi-mbii7dj3-eastus2.cognitiveservices.azure.com/openai/deployments/gpt-audio-mini/chat/completions?api-version=2025-01-01-preview",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" }, // api-key injected by OneCLI gateway
      body: JSON.stringify({
        modalities: ["text", "audio"],
        audio: { voice: "nova", format: "opus" },
        messages: [
          { role: "system", content: "Read the following message aloud naturally and conversationally. Match the language of the text. Do not add anything — just speak the message as given." },
          { role: "user", content: text },
        ],
      }),
    },
  );
  if (!res.ok) { console.error("TTS error", res.status, await res.text()); process.exit(1); }
  const data = await res.json();
  const b64 = data.choices?.[0]?.message?.audio?.data;
  if (!b64) { console.error("No audio in response"); process.exit(1); }
  const out = "/workspace/agent/voice-" + Date.now() + ".ogg";
  fs.writeFileSync(out, Buffer.from(b64, "base64"));
  console.log(out);
})();
' "YOUR REPLY TEXT HERE"
```

2. Deliver it with the **`send_file`** MCP tool, passing the `.ogg` path. `send_file` renders
   `.ogg`/`.opus` as a Push-To-Talk **voice note** automatically.

Notes:
- The Azure endpoint above is configured for this install. Voice `nova` works well across
  Spanish/Hebrew/English; the model matches the language of the text.
- If the script errors with 401/403, the Azure credential isn't reaching the gateway — fall back
  to a short text reply and mention voice is temporarily unavailable.
