/**
 * Gemini video understanding — `analyze_video` MCP tool (v1 parity).
 *
 * Watches a YouTube URL or a local video file and answers a question about it
 * using Gemini's REAL visual + audio understanding (not just captions). Restores
 * the v1 capability dropped in the v2 migration.
 *
 * Uses the official `@google/genai` SDK (same one the media-generator skill
 * uses). The Google AI Studio key is injected by the OneCLI gateway at the proxy
 * boundary (the `x-goog-api-key` header on calls to generativelanguage.googleapis.com);
 * we pass a placeholder so the SDK can build the request — the gateway replaces
 * it. The agent container's Bun runtime routes the SDK's fetch through HTTPS_PROXY.
 *
 * Paths:
 *   - YouTube / http(s) URL → fileData URI part (no upload).
 *   - Local file ≤18MB      → inline base64 part (cheap, one round-trip).
 *   - Local file >18MB      → Files API upload + poll until ACTIVE.
 */
import fs from 'fs';

import { GoogleGenAI, createUserContent, createPartFromUri, createPartFromBase64 } from '@google/genai';

import { registerTools } from './server.js';
import type { McpToolDefinition } from './types.js';

const INLINE_LIMIT = 18 * 1024 * 1024; // Gemini inline cap ~20MB; headroom for base64+JSON.
const ACTIVATE_TIMEOUT_MS = 120_000;

let client: GoogleGenAI | null = null;
function genai(): GoogleGenAI {
  // Real key injected by OneCLI at the proxy; the placeholder just satisfies the SDK.
  if (!client) client = new GoogleGenAI({ apiKey: process.env.GOOGLE_API_KEY || 'onecli-gateway-injected' });
  return client;
}

function ok(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}
function err(text: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${text}` }], isError: true };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mimeFor(p: string): string {
  const lower = p.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  return 'video/mp4';
}

const analyzeVideo: McpToolDefinition = {
  tool: {
    name: 'analyze_video',
    description:
      'Watch a YouTube URL or local video file and answer a question about it. Uses Gemini for REAL visual + audio understanding (not just captions). Use when a video has no captions, when you need to describe what is SHOWN, or for any WhatsApp video attachment (path under /workspace/attachments/). Latency ~10–30s. Default model gemini-2.5-flash.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        url_or_path: {
          type: 'string',
          description: 'A YouTube/http(s) URL, or an absolute path to a local video file (e.g. /workspace/attachments/clip.mp4).',
        },
        question: {
          type: 'string',
          description: 'What you want to know. Be specific, e.g. "list every ride shown", "what is the kid doing at the end?", "summarize the visually-shown content in 5 bullets".',
        },
        model: {
          type: 'string',
          enum: ['gemini-2.5-flash', 'gemini-2.5-pro'],
          description: 'Default gemini-2.5-flash (cheap, fast). Use gemini-2.5-pro only for complex reasoning.',
        },
      },
      required: ['url_or_path', 'question'],
    },
  },
  async handler(args) {
    const urlOrPath = args.url_or_path as string;
    const question = args.question as string;
    if (!urlOrPath) return err('url_or_path is required');
    if (!question) return err('question is required');
    const model = (args.model as string) || 'gemini-2.5-flash';

    try {
      const ai = genai();
      const isUrl = /^https?:\/\//i.test(urlOrPath);
      let videoPart;

      if (isUrl) {
        // YouTube / http(s) URL → bare fileData.fileUri (NO mimeType; Google
        // resolves the URI server-side). This works for normal public videos.
        // Some videos are silently dropped by Google (age-restricted, private,
        // region-locked, or very old/low-res like the 2005 "Me at the zoo") —
        // the part vanishes and the model would hallucinate. We detect that
        // below by checking the response has a VIDEO modality before trusting it.
        videoPart = { fileData: { fileUri: urlOrPath } };
      } else {
        if (!fs.existsSync(urlOrPath)) return err(`File not found: ${urlOrPath}`);
        const mime = mimeFor(urlOrPath);
        if (fs.statSync(urlOrPath).size <= INLINE_LIMIT) {
          videoPart = createPartFromBase64(fs.readFileSync(urlOrPath).toString('base64'), mime);
        } else {
          // Large file → Files API upload, then poll until Gemini has transcoded it.
          let file = await ai.files.upload({ file: urlOrPath, config: { mimeType: mime } });
          const startedAt = Date.now();
          while (String(file.state) === 'PROCESSING' && Date.now() - startedAt < ACTIVATE_TIMEOUT_MS) {
            await sleep(2000);
            if (!file.name) break;
            file = await ai.files.get({ name: file.name });
          }
          if (String(file.state) === 'FAILED') return err('Gemini Files API reported FAILED — the file may be unreadable.');
          if (String(file.state) !== 'ACTIVE' || !file.uri) {
            return err(`Gemini file processing did not finish in 2 minutes (state=${file.state}). Try a shorter clip.`);
          }
          videoPart = createPartFromUri(file.uri, file.mimeType || mime);
        }
      }

      const response = await ai.models.generateContent({
        model,
        contents: createUserContent([videoPart, question]),
      });

      // Anti-hallucination guard: confirm the video actually reached the model.
      // When Google can't access a URL it silently drops the part and the prompt
      // arrives text-only — the model then confabulates. Refuse unless a VIDEO
      // modality is present in the prompt token breakdown.
      const details = response.usageMetadata?.promptTokensDetails ?? [];
      const sawVideo = details.some((d) => String(d.modality).toUpperCase() === 'VIDEO');
      if (!sawVideo) {
        return err(
          'Gemini could not access this video, so no analysis was possible (the URL may be age-restricted, private, region-locked, or an unsupported/old format). Try a different link, or download the file and pass a local path — I will NOT guess at the contents.',
        );
      }

      const text = response.text;
      if (!text) return err('Gemini returned no text for this video.');
      const tokens = response.usageMetadata?.totalTokenCount;
      return ok(tokens ? `${text}\n\n_[tokens: ${tokens}]_` : text);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

registerTools([analyzeVideo]);
