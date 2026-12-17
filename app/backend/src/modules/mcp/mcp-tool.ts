import type { McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import { McpApi, McpApiError } from './mcp-api';
import { MAX_ANSWER } from './mcp.constants';

/** What a tool works with: the REST API as the token's owner, and that person's settings. */
export interface McpToolContext {
  api: McpApi;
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
  /** Changes data: offered only to read & write tokens. */
  write?: boolean;
  /** Removes or overwrites something: clients may ask the person first. */
  destructive?: boolean;
  /** Calling it again with the same input changes nothing more. */
  idempotent?: boolean;
  /** Only with other people around: not offered in single-user mode. */
  multiUserOnly?: boolean;
  /** Returns plain data, sent to the agent as JSON. */
  run: (input: z.output<Input>, ctx: McpToolContext) => Promise<unknown>;
}

export interface McpTool {
  name: string;
  write: boolean;
  multiUserOnly: boolean;
  register: (server: McpServer, ctx: McpToolContext, onError: (error: unknown) => void) => void;
}

const text = (value: string) => [{ type: 'text' as const, text: value }];

export function defineTool<Input extends z.ZodObject>(def: ToolDefinition<Input>): McpTool {
  const write = def.write === true;
  const handle = async (input: z.output<Input>, ctx: McpToolContext, onError: (error: unknown) => void) => {
    try {
      const answer = JSON.stringify(await def.run(input, ctx));
      // Only for reading: a change has been made by now, and must not be reported as failed.
      if (!write && answer.length > MAX_ANSWER) {
        throw new McpInputError('The answer is too long. Ask for less: a smaller limit or narrower filters');
      }
      return { content: text(answer) };
    } catch (error) {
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
    write,
    multiUserOnly: def.multiUserOnly === true,
    register: (server, ctx, onError) => {
      const schema: z.ZodObject = def.input;
      server.registerTool(
        def.name,
        {
          title: def.title,
          description: def.description,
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
