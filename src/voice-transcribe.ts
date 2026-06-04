/**
 * Incoming voice "hearing" — host-side.
 *
 * WhatsApp voice notes are fed to Azure OpenAI `gpt-audio-mini` as AUDIO INPUT
 * (input_audio) so the model actually *hears* the recording, not just transcribes
 * it. This lets it identify the speaker by voice — notably distinguishing the
 * child Dante from Vanesa when a message arrives from Vanesa's phone (the family's
 * shared-device case). Returns the transcript + identified speaker so the agent
 * (Claude) receives enriched text.
 *
 * Host-side because Claude can't ingest audio. Uses the Azure key from .env
 * directly (the host is not behind the OneCLI proxy).
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

import { readEnvFile } from './env.js';
import { log } from './log.js';
import { DATA_DIR } from './config.js';

const execFileAsync = promisify(execFile);
const MODEL = 'gpt-audio-mini';
const API_VERSION = '2025-01-01-preview';

interface AzureCfg {
  apiKey: string;
  endpoint: string;
}

function getAzure(): AzureCfg | null {
  const env = readEnvFile(['AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_ENDPOINT']);
  const apiKey = process.env.AZURE_OPENAI_API_KEY || env.AZURE_OPENAI_API_KEY;
  const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || env.AZURE_OPENAI_ENDPOINT || '').replace(/\/$/, '');
  if (!apiKey || !endpoint) return null;
  return { apiKey, endpoint };
}

/** Vanesa's JID from the family registry, for child-voice (Dante) detection. */
let vanesaJid: string | null | undefined;
function getVanesaJid(): string | null {
  if (vanesaJid !== undefined) return vanesaJid;
  try {
    const reg = JSON.parse(
      fs.readFileSync(path.join(DATA_DIR, 'family-memory', 'shared', 'profiles', 'registry.json'), 'utf-8'),
    );
    const v = (reg.users || []).find((u: { name?: string; username?: string }) =>
      [u.name, u.username].some((n) => (n || '').toLowerCase() === 'vanesa'),
    );
    vanesaJid = v?.jid || null;
  } catch {
    vanesaJid = null;
  }
  return vanesaJid ?? null;
}

async function oggToMp3(audio: Buffer): Promise<Buffer> {
  const ts = Date.now();
  const inPath = path.join(os.tmpdir(), `nanoclaw-vin-${ts}.ogg`);
  const outPath = path.join(os.tmpdir(), `nanoclaw-vin-${ts}.mp3`);
  fs.writeFileSync(inPath, audio);
  try {
    await execFileAsync('ffmpeg', ['-i', inPath, '-loglevel', 'error', '-f', 'mp3', '-y', outPath]);
    return fs.readFileSync(outPath);
  } finally {
    for (const p of [inPath, outPath]) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Transcribe a voice note and identify the speaker by listening to the audio.
 * Returns null if voice support isn't configured or the call fails.
 */
export async function transcribeAndIdentify(
  audio: Buffer,
  senderName: string,
  senderJid: string,
): Promise<{ transcript: string; speaker: string } | null> {
  const cfg = getAzure();
  if (!cfg) return null;

  let mp3: Buffer;
  try {
    mp3 = await oggToMp3(audio);
  } catch (err) {
    log.warn('Voice: ffmpeg transcode failed', { err });
    return null;
  }

  const isVanesa = !!getVanesaJid() && senderJid.startsWith(getVanesaJid()!.split('@')[0]);
  const danteRule = isVanesa
    ? " This message is from Vanesa's phone — if the voice sounds like a young child (age 3–6), the speaker is her son Dante; otherwise it's Vanesa."
    : '';

  const body = {
    modalities: ['text'],
    messages: [
      {
        role: 'system',
        content:
          'You transcribe WhatsApp voice messages for a family assistant and identify who is speaking by their voice.',
      },
      {
        role: 'user',
        content: [
          { type: 'input_audio', input_audio: { data: mp3.toString('base64'), format: 'mp3' } },
          {
            type: 'text',
            text:
              `Transcribe this voice message verbatim in its original language. The sender's phone is registered to "${senderName}".${danteRule}` +
              ' Reply with ONLY compact JSON: {"speaker":"<name>","transcript":"<text>"}.',
          },
        ],
      },
    ],
  };

  try {
    const res = await fetch(
      `${cfg.endpoint}/openai/deployments/${MODEL}/chat/completions?api-version=${API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': cfg.apiKey },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      log.warn('Voice: transcription API error', { status: res.status, text: await res.text() });
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = data.choices?.[0]?.message?.content?.trim() || '';
    // Tolerate code fences / extra prose around the JSON.
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as { speaker?: string; transcript?: string };
        if (parsed.transcript) {
          return { transcript: parsed.transcript, speaker: parsed.speaker || senderName };
        }
      } catch {
        /* fall through */
      }
    }
    // Fallback: treat the whole response as the transcript.
    if (raw) return { transcript: raw, speaker: senderName };
    return null;
  } catch (err) {
    log.warn('Voice: transcription request failed', { err });
    return null;
  }
}
