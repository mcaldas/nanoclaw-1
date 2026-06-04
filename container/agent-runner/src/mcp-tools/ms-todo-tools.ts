/**
 * Microsoft To Do MCP tools: todo_list, todo_add, todo_update, todo_complete.
 *
 * Backs the `shopping` skill (reads/updates the grocery list in MS To Do).
 * Credentials are file-mounted (see ../ms-todo.ts) — OneCLI can't do the OAuth
 * refresh flow. If creds aren't mounted, the tools return a clear error.
 */
import { registerTools } from './server.js';
import type { McpToolDefinition } from './types.js';
import {
  listTasks,
  addTask,
  updateTask,
  completeTask,
  uncompleteTask,
  deleteTask,
  getLists,
  createList,
  renameList,
  deleteList,
} from '../ms-todo.js';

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

const todoUncomplete: McpToolDefinition = {
  tool: {
    name: 'todo_uncomplete',
    description: 'Reopen a completed Microsoft To Do task (status → notStarted) by task_id.',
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
      const t = await uncompleteTask(args.task_id as string, args.list_name as string | undefined);
      return ok(`Reopened task ${t.id}`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoDeleteTask: McpToolDefinition = {
  tool: {
    name: 'todo_delete_task',
    description: 'Permanently delete a Microsoft To Do task by task_id (e.g. a typo or duplicate). Destructive.',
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
      await deleteTask(args.task_id as string, args.list_name as string | undefined);
      return ok(`Deleted task ${args.task_id}`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoLists: McpToolDefinition = {
  tool: {
    name: 'todo_lists',
    description: 'List all Microsoft To Do lists (id + display name). Use to discover available lists before targeting one by name.',
    inputSchema: { type: 'object' as const, properties: {} },
  },
  async handler() {
    try {
      const lists = await getLists();
      return ok(JSON.stringify(lists.map((l) => ({ id: l.id, name: l.displayName })), null, 2));
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoListCreate: McpToolDefinition = {
  tool: {
    name: 'todo_list_create',
    description: 'Create a new Microsoft To Do list (e.g. "Disney trip", "Packing"). Returns the new list id + name.',
    inputSchema: {
      type: 'object' as const,
      properties: { name: { type: 'string', description: 'Display name for the new list' } },
      required: ['name'],
    },
  },
  async handler(args) {
    try {
      if (!args.name) return err('name is required');
      const l = await createList(args.name as string);
      return ok(`Created list "${l.displayName}" (${l.id})`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoListRename: McpToolDefinition = {
  tool: {
    name: 'todo_list_rename',
    description: 'Rename an existing Microsoft To Do list.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        list_name: { type: 'string', description: 'Current list name' },
        new_name: { type: 'string', description: 'New display name' },
      },
      required: ['list_name', 'new_name'],
    },
  },
  async handler(args) {
    try {
      if (!args.list_name || !args.new_name) return err('list_name and new_name are required');
      const l = await renameList(args.list_name as string, args.new_name as string);
      return ok(`Renamed list to "${l.displayName}"`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

const todoListDelete: McpToolDefinition = {
  tool: {
    name: 'todo_list_delete',
    description: 'Permanently delete a Microsoft To Do list and all its tasks. Destructive — requires confirm=true.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        list_name: { type: 'string', description: 'List name to delete' },
        confirm: { type: 'boolean', description: 'Must be true to actually delete (safety guard)' },
      },
      required: ['list_name'],
    },
  },
  async handler(args) {
    try {
      if (!args.list_name) return err('list_name is required');
      if (args.confirm !== true) return err('Refusing to delete: pass confirm=true to delete the list and all its tasks.');
      await deleteList(args.list_name as string);
      return ok(`Deleted list "${args.list_name}"`);
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }
  },
};

registerTools([
  todoList,
  todoAdd,
  todoUpdate,
  todoComplete,
  todoUncomplete,
  todoDeleteTask,
  todoLists,
  todoListCreate,
  todoListRename,
  todoListDelete,
]);
