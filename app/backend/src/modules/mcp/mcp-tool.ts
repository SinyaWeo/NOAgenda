import type { McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import type { TokenArea } from '../../common/token-limit';
import type { TokenScope } from '../../common/token-scope';
import type { McpApi } from './mcp-api';
import { McpApiError, McpApprovalPending } from './mcp-api';
import { MAX_ANSWER } from './mcp.constants';

/** What a tool works with: the REST API as the token's owner, and that person's settings. */
export interface McpToolContext {
  api: McpApi;
  /** The token's owner, the user the tools act for. */
  userId: number;
  timeZone: string;
  /** Single-user mode: the routes about other people are off. */
  singleUser: boolean;
}

/** Wrong input that the schema cannot express (e.g. 30 February). The agent sees the message. */
export class McpInputError extends Error {}

interface ToolDefinition<Input extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: Input;
  /** The scope the routes it calls need: offered only to tokens that have it. Left out: it only reads. */
  needs?: TokenScope;
  /** What it is about, for tokens limited to chosen projects (default `nodes`; several: any of them will do);
   * null: not for them. */
  area?: TokenArea | TokenArea[] | null;
  /** Removes or overwrites something: clients may ask the person first. */
  destructive?: boolean;
  /** Calling it again with the same input changes nothing more. */
  idempotent?: boolean;
  /** It may be kept for the user's approval (a route marked @NeedsApproval): said in its description. */
  mayNeedApproval?: boolean;
  /** Only with other people around: not offered in single-user mode. */
  multiUserOnly?: boolean;
  /** Returns plain data, sent to the agent as JSON. */
  run: (input: z.output<Input>, ctx: McpToolContext) => Promise<unknown>;
}

export interface McpTool {
  name: string;
  needs: TokenScope;
  areas: TokenArea[];
  multiUserOnly: boolean;
  register: (server: McpServer, ctx: McpToolContext, onError: (error: unknown) => void) => void;
}

const text = (value: string) => [{ type: 'text' as const, text: value }];

/** What a tool answers when its change was kept for the user's approval. */
function waiting(p: McpApprovalPending) {
  return {
    waitingForApproval: true,
    proposalId: p.proposalId,
    expiresAt: p.expiresAt,
    message:
      'Nothing has been changed yet: the user must approve this in NOAgenda. Tell them so. Do not retry it, and do ' +
      'not try to reach the same another way; check the outcome later with get_approval.',
  };
}

export function defineTool<Input extends z.ZodObject>(def: ToolDefinition<Input>): McpTool {
  const needs = def.needs ?? 'read';
  const write = needs !== 'read';
  const handle = async (input: z.output<Input>, ctx: McpToolContext, onError: (error: unknown) => void) => {
    try {
      const answer = JSON.stringify(await def.run(input, ctx));
      // Only for reading: a change has been made by now, and must not be reported as failed.
      if (!write && answer.length > MAX_ANSWER) {
        throw new McpInputError('The answer is too long. Ask for less: a smaller limit or narrower filters');
      }
      return { content: text(answer) };
    } catch (error) {
      // Not done, and not failed either: the user decides in the app.
      if (error instanceof McpApprovalPending) return { content: text(JSON.stringify(waiting(error))) };
      // A refusal is an answer for the agent; anything unexpected is logged here and stays vague there.
      if (error instanceof McpApiError || error instanceof McpInputError) {
        return { content: text(error.message), isError: true };
      }
      onError(error);
      return { content: text('The tool failed unexpectedly'), isError: true };
    }
  };
  return {
    name: def.name,
    needs,
    areas: def.area === null ? [] : [def.area ?? 'nodes'].flat(),
    multiUserOnly: def.multiUserOnly === true,
    register: (server, ctx, onError) => {
      const schema: z.ZodObject = def.input;
      server.registerTool(
        def.name,
        {
          title: def.title,
          description: def.mayNeedApproval
            ? `${def.description} It may have to wait for the user's approval (answer: waitingForApproval).`
            : def.description,
          inputSchema: schema,
          annotations: {
            readOnlyHint: !write,
            destructiveHint: def.destructive === true,
            idempotentHint: !write || def.idempotent === true,
            openWorldHint: false,
          },
        },
        // The SDK has validated the input against this very schema.
        (input) => handle(input as z.output<Input>, ctx, onError),
      );
    },
  };
}
