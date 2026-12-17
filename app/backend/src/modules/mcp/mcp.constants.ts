/** Admin setting: 'false' turns the MCP server off for everyone (API tokens keep working over REST). */
export const MCP_ENABLED_KEY = 'mcpEnabled';
export const MCP_DISABLED = 'The MCP server is turned off by the administrator';
export const NO_BATCHES = 'Batches are not supported: send one JSON-RPC message per request';

/** On unless the stored setting says 'false'. */
export function mcpEnabled(value: string | null): boolean {
  return value !== 'false';
}

/** The longest answer of a reading tool, in characters: more would flood the agent's context. */
export const MAX_ANSWER = 200_000;
/** Longest text of one item in a list; the tool for that single item gives the rest. */
export const MAX_LISTED_TEXT = 500;
/** Longest comment shown with its task; list_comments gives whole ones. */
export const MAX_COMMENT_EXCERPT = 2000;
/** How much of a text file read_attachment gives at once. */
export const FILE_PAGE = 50_000;
