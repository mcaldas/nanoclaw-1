/**
 * Microsoft To Do MCP tools: todo_list, todo_add, todo_update, todo_complete.
 *
 * Backs the `shopping` skill (reads/updates the grocery list in MS To Do).
 * Credentials are file-mounted (see ../ms-todo.ts) — OneCLI can't do the OAuth
 * refresh flow. If creds aren't mounted, the tools return a clear error.
 */
import { registerTools } from './server.js';
import type { McpToolDefinition } from './types.js';
import { listTasks, addTask, updateTask, completeTask } from '../ms-todo.js';

function ok(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}
function err(text: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${text}` }], isError: true };
}

const todoList: McpToolDefinition = {
  tool: {
    name: 'todo_list',
    description:
      'List tasks from a Microsoft To Do list (default: the configured grocery list). Returns task_id, title, status, and notes for each item.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        list_name: { type: 'string', description: 'List name (defaults to the configured list)' },
        include_completed: { type: 'boolean', description: 'Include completed tasks (default false)' },
      },
    },
  },
  async handler(args) {
    try {
      const tasks = await listTasks(Boolean(args.include_completed), args.list_name as string | undefined);
      const rows = tasks.map((t) => ({
        task_id: t.id,
        title: t.title,
        status: t.status,
        notes: t.body?.content || '',
      }));
      return ok(JSON.stringify(rows, null, 2));
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoAdd: McpToolDefinition = {
  tool: {
    name: 'todo_add',
    description: 'Add a task to a Microsoft To Do list (default: the configured grocery list).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        title: { type: 'string', description: 'Task title (the grocery item)' },
        notes: { type: 'string', description: 'Optional notes' },
        list_name: { type: 'string', description: 'List name (defaults to the configured list)' },
      },
      required: ['title'],
    },
  },
  async handler(args) {
    try {
      if (!args.title) return err('title is required');
      const t = await addTask(args.title as string, args.notes as string | undefined, args.list_name as string | undefined);
      return ok(`Added task ${t.id}: ${t.title}`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoUpdate: McpToolDefinition = {
  tool: {
    name: 'todo_update',
    description:
      "Update a Microsoft To Do task by task_id. Set `notes` (e.g. product details/prices) without changing the title.",
    inputSchema: {
      type: 'object' as const,
      properties: {
        task_id: { type: 'string', description: 'The task id (from todo_list)' },
        notes: { type: 'string', description: 'New notes content' },
        title: { type: 'string', description: 'New title (usually leave unchanged)' },
        list_name: { type: 'string', description: 'List name (defaults to the configured list)' },
      },
      required: ['task_id'],
    },
  },
  async handler(args) {
    try {
      if (!args.task_id) return err('task_id is required');
      const t = await updateTask(
        args.task_id as string,
        { notes: args.notes as string | undefined, title: args.title as string | undefined },
        args.list_name as string | undefined,
      );
      return ok(`Updated task ${t.id}`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoComplete: McpToolDefinition = {
  tool: {
    name: 'todo_complete',
    description: 'Mark a Microsoft To Do task complete by task_id.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        task_id: { type: 'string', description: 'The task id (from todo_list)' },
        list_name: { type: 'string', description: 'List name (defaults to the configured list)' },
      },
      required: ['task_id'],
    },
  },
  async handler(args) {
    try {
      if (!args.task_id) return err('task_id is required');
      const t = await completeTask(args.task_id as string, args.list_name as string | undefined);
      return ok(`Completed task ${t.id}`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

registerTools([todoList, todoAdd, todoUpdate, todoComplete]);
