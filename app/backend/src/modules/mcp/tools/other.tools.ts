import { z } from 'zod';
import { IDEA_TARGETS } from '../../idea/dto/idea.dto';
import type { IdeaView } from '../../idea/idea.service';
import type { Label } from '../../label/label.entity';
import type { User } from '../../user/user.entity';
import { formatLocalDate } from '../mcp-dates';
import { defineTool, McpInputError, type McpTool } from '../mcp-tool';
import { ideaView, labelView, userView, type Json } from '../mcp-views';
import { McpApiError, NOT_FOUND } from '../mcp-api';
import { MAX_LISTED_TEXT } from '../mcp.constants';
import { id, page, pageOf } from './fields';

const getCurrentUser = defineTool({
  name: 'get_current_user',
  title: 'Who and when',
  area: 'open',
  description:
    "The user this connection acts for, with their time zone, language and current local time. Use it to resolve 'today' or 'tomorrow'.",
  input: z.strictObject({}),
  run: async (_input, { api, timeZone }) => {
    const me = await api.get<User>('/users/me');
    return {
      ...userView(me),
      language: me.language ?? 'en',
      timeZone,
      now: formatLocalDate(new Date(), true, timeZone),
    };
  },
});

const listLabels = defineTool({
  name: 'list_labels',
  title: 'List labels',
  area: 'open',
  description: "The labels the user can put on tasks: their own and the app's built-in ones (titles in English).",
  input: z.strictObject({}),
  run: async (_input, { api }) => ({ labels: (await api.get<Label[]>('/labels')).map(labelView) }),
});

const createLabel = defineTool({
  name: 'create_label',
  title: 'Create a label',
  area: null,
  description: 'Create a personal label. Check list_labels first: an existing one may fit.',
  needs: 'add',
  input: z.strictObject({
    title: z.string().trim().min(1).max(100),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional()
      .describe('Hex colour like #6366f1'),
  }),
  run: async (input, { api }) => labelView(await api.post<Label>('/labels', input)),
});

const text = z.string().trim().min(1).max(20000);

const listIdeas = defineTool({
  name: 'list_ideas',
  title: 'List ideas',
  area: 'ideas',
  description:
    "The user's ideas (private notes) and those shared with their teams, open ones first. " +
    'Long texts are shortened (marked `shortened`): get_idea gives the whole one.',
  input: z.strictObject({
    projectId: id('Only ideas attached to this project').optional(),
    inbox: z.literal(true).optional().describe("Only the user's unsorted open ideas"),
    page,
    limit: z.int().min(1).max(200).default(50),
  }),
  run: async ({ page: number, limit, ...filter }, { api, timeZone }) => {
    const { items, ...rest } = pageOf(await api.get<Json<IdeaView>[]>('/ideas', filter), number, limit);
    return { ideas: items.map((i) => ideaView(i, timeZone, MAX_LISTED_TEXT)), ...rest };
  },
});

const getIdea = defineTool({
  name: 'get_idea',
  title: 'Get an idea',
  area: 'ideas',
  description: 'One idea with its whole text.',
  input: z.strictObject({ ideaId: id('The idea') }),
  run: async ({ ideaId }, { api, timeZone }) => {
    // The REST API has no route for a single idea; the list holds everything the user may see.
    const idea = (await api.get<Json<IdeaView>[]>('/ideas')).find((i) => i.id === ideaId);
    if (!idea) throw new McpApiError(404, NOT_FOUND);
    return ideaView(idea, timeZone);
  },
});

const createIdea = defineTool({
  name: 'create_idea',
  title: 'Note down an idea',
  area: 'ideas',
  description: 'Save a private note, optionally attached to a project. For something to be done, use create_task.',
  needs: 'add',
  input: z.strictObject({
    text,
    projectId: id('Attach it to this project').optional(),
    inbox: z.boolean().optional().describe('Put it in the Inbox, to be sorted later'),
  }),
  run: async (input, { api, timeZone }) => ideaView(await api.post<Json<IdeaView>>('/ideas', input), timeZone),
});

const updateIdea = defineTool({
  name: 'update_idea',
  mayNeedApproval: true,
  title: 'Update an idea',
  area: 'ideas',
  description: "Change one of the user's own ideas: its text, whether it is done, or the project it is attached to.",
  needs: 'write',
  destructive: true,
  idempotent: true,
  input: z.strictObject({
    ideaId: id('The idea'),
    text: text.optional().describe('Replaces the whole text: read it with get_idea first, lists shorten it'),
    done: z.boolean().optional(),
    projectId: id('The project').nullable().optional().describe('Attach it to this project; null detaches it'),
  }),
  run: async ({ ideaId, ...changes }, { api, timeZone }) => {
    if (!Object.values(changes).some((v) => v !== undefined)) throw new McpInputError('Nothing to change');
    return ideaView(await api.put<Json<IdeaView>>(`/ideas/${ideaId}`, changes), timeZone);
  },
});

const convertIdea = defineTool({
  name: 'convert_idea',
  mayNeedApproval: true,
  title: 'Turn an idea into a task or project',
  area: 'ideas',
  description:
    "Turn one of the user's own ideas into a task (in the idea's project, if it has one) or a new project. " +
    'The first line becomes the title, the whole text the description, and the idea goes to the trash.',
  needs: 'write',
  destructive: true,
  input: z.strictObject({ ideaId: id('The idea'), to: z.enum(IDEA_TARGETS) }),
  run: ({ ideaId, to }, { api }) => api.post<{ type: string; id: number }>(`/ideas/${ideaId}/convert`, { to }),
});

export const OTHER_TOOLS: McpTool[] = [
  getCurrentUser,
  listLabels,
  createLabel,
  listIdeas,
  getIdea,
  createIdea,
  updateIdea,
  convertIdea,
];
