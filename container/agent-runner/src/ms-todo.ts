/**
 * Microsoft To Do — Graph API client (v2)
 *
 * Raw fetch() against Microsoft Graph v1.0 with OAuth refresh-token flow.
 *
 * Credentials: MS To Do uses OAuth (the refresh exchange needs client_id/secret/
 * refresh_token in the request BODY), which the OneCLI header/query injector can't
 * provide. So creds are supplied via a mounted file at
 *   /workspace/extra/ms-todo/creds.json  → { client_id, client_secret, refresh_token, list_name }
 * The refresh_token ROTATES on every refresh, so the new token is persisted next to
 * it (token.json) — a stable, RW mount that survives session changes.
 */

import fs from 'fs';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const CREDS_DIR = '/workspace/extra/ms-todo';
const CREDS_FILE = `${CREDS_DIR}/creds.json`;
const TOKEN_FILE = `${CREDS_DIR}/token.json`;

interface Creds {
  client_id: string;
  client_secret: string;
  refresh_token: string;
  list_name?: string;
}

interface TokenData {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch ms
}

let cachedToken: TokenData | null = null;
let cachedCreds: Creds | null = null;

function getCreds(): Creds {
  if (cachedCreds) return cachedCreds;
  if (!fs.existsSync(CREDS_FILE)) {
    throw new Error(
      `MS To Do credentials not found at ${CREDS_FILE}. The shopping/to-do integration is not configured.`,
    );
  }
  const c = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf-8')) as Creds;
  if (!c.client_id || !c.client_secret || !c.refresh_token) {
    throw new Error('MS To Do creds.json is missing client_id, client_secret, or refresh_token');
  }
  cachedCreds = c;
  return c;
}

function loadPersistedToken(): TokenData | null {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf-8')) as TokenData;
    }
  } catch {
    /* corrupt — ignore */
  }
  return null;
}

function persistToken(token: TokenData): void {
  try {
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(token, null, 2));
  } catch (err) {
    console.error(`[ms-todo] Failed to persist token: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function refreshAccessToken(refreshToken: string): Promise<TokenData> {
  const { client_id, client_secret } = getCreds();
  const body = new URLSearchParams({
    client_id,
    client_secret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    scope: 'Tasks.ReadWrite offline_access',
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Token refresh failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  const token: TokenData = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000 - 60_000,
  };
  persistToken(token);
  return token;
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expires_at) return cachedToken.access_token;
  const persisted = loadPersistedToken();
  if (persisted && Date.now() < persisted.expires_at) {
    cachedToken = persisted;
    return persisted.access_token;
  }
  const refreshToken = persisted?.refresh_token || cachedToken?.refresh_token || getCreds().refresh_token;
  cachedToken = await refreshAccessToken(refreshToken);
  return cachedToken.access_token;
}

async function graphRequest(method: string, path: string, body?: unknown): Promise<unknown> {
  const token = await getAccessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${GRAPH_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`Graph API ${method} ${path} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

// ── Public API ──────────────────────────────────────────────

export interface TodoTask {
  id: string;
  title: string;
  status: string;
  body?: { content: string; contentType: string };
}

interface TaskListResponse {
  value: Array<{ id: string; displayName: string }>;
}
interface TasksResponse {
  value: TodoTask[];
}

const resolvedListIdByName = new Map<string, string>();

export async function getListId(listName?: string): Promise<string> {
  const name = (listName || getCreds().list_name || 'Shufersal').toLowerCase();
  const cached = resolvedListIdByName.get(name);
  if (cached) return cached;
  const data = (await graphRequest('GET', '/me/todo/lists')) as TaskListResponse;
  const match = data.value.find((l) => l.displayName.toLowerCase() === name);
  if (!match) {
    const available = data.value.map((l) => l.displayName).join(', ');
    throw new Error(`List "${name}" not found. Available lists: ${available}`);
  }
  resolvedListIdByName.set(name, match.id);
  return match.id;
}

export async function listTasks(includeCompleted = false, listName?: string): Promise<TodoTask[]> {
  const listId = await getListId(listName);
  const filter = includeCompleted ? '' : "?$filter=status ne 'completed'";
  const data = (await graphRequest('GET', `/me/todo/lists/${listId}/tasks${filter}`)) as TasksResponse;
  return data.value;
}

export async function addTask(title: string, notes?: string, listName?: string): Promise<TodoTask> {
  const listId = await getListId(listName);
  const body: Record<string, unknown> = { title };
  if (notes) body.body = { content: notes, contentType: 'text' };
  return (await graphRequest('POST', `/me/todo/lists/${listId}/tasks`, body)) as TodoTask;
}

export async function updateTask(
  taskId: string,
  params: { title?: string; notes?: string },
  listName?: string,
): Promise<TodoTask> {
  const listId = await getListId(listName);
  const body: Record<string, unknown> = {};
  if (params.title !== undefined) body.title = params.title;
  if (params.notes !== undefined) body.body = { content: params.notes, contentType: 'text' };
  return (await graphRequest('PATCH', `/me/todo/lists/${listId}/tasks/${taskId}`, body)) as TodoTask;
}

export async function completeTask(taskId: string, listName?: string): Promise<TodoTask> {
  const listId = await getListId(listName);
  return (await graphRequest('PATCH', `/me/todo/lists/${listId}/tasks/${taskId}`, {
    status: 'completed',
  })) as TodoTask;
}

/** Reopen a completed task (status → notStarted). */
export async function uncompleteTask(taskId: string, listName?: string): Promise<TodoTask> {
  const listId = await getListId(listName);
  return (await graphRequest('PATCH', `/me/todo/lists/${listId}/tasks/${taskId}`, {
    status: 'notStarted',
  })) as TodoTask;
}

/** Permanently delete a task. */
export async function deleteTask(taskId: string, listName?: string): Promise<void> {
  const listId = await getListId(listName);
  await graphRequest('DELETE', `/me/todo/lists/${listId}/tasks/${taskId}`);
}

// ── List lifecycle ──────────────────────────────────────────

/** Enumerate all To Do lists (id + display name). */
export async function getLists(): Promise<Array<{ id: string; displayName: string }>> {
  const data = (await graphRequest('GET', '/me/todo/lists')) as TaskListResponse;
  return data.value;
}

/** Create a new list. Returns the created list. */
export async function createList(displayName: string): Promise<{ id: string; displayName: string }> {
  const created = (await graphRequest('POST', '/me/todo/lists', { displayName })) as {
    id: string;
    displayName: string;
  };
  resolvedListIdByName.set(displayName.toLowerCase(), created.id);
  return created;
}

/** Rename an existing list (looked up by current name). */
export async function renameList(
  listName: string,
  newName: string,
): Promise<{ id: string; displayName: string }> {
  const listId = await getListId(listName);
  const updated = (await graphRequest('PATCH', `/me/todo/lists/${listId}`, {
    displayName: newName,
  })) as { id: string; displayName: string };
  resolvedListIdByName.delete(listName.toLowerCase());
  resolvedListIdByName.set(newName.toLowerCase(), listId);
  return updated;
}

/** Delete a list (looked up by name). Destructive — removes all its tasks. */
export async function deleteList(listName: string): Promise<void> {
  const listId = await getListId(listName);
  await graphRequest('DELETE', `/me/todo/lists/${listId}`);
  resolvedListIdByName.delete(listName.toLowerCase());
}
