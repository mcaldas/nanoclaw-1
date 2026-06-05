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
        // Gemini's server-side URL ingestion (incl. YouTube) is NOT enabled for
        // this API key — Google silently DROPS the fileData.fileUri part, the
        // prompt arrives as text-only, and the model hallucinates. Confirmed via
        // usageMetadata (promptTokenCount=4, TEXT modality only). So we refuse
        // URLs rather than confabulate. yt-dlp downloads them to a local file,
        // which the (working) inline path below then analyzes.
        return err(
          'Analyzing a URL/YouTube link directly is not supported here (the model cannot fetch the URL). Download the video to a local file first, then call analyze_video with that path.',
        );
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
