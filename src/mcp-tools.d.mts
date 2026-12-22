import type { AgentTemplate } from './index.d.mts';
import type { BatchPlan } from './batch.mjs';
type AgentRef = string | Pick<AgentTemplate, 'id'>;
export declare const MCP_PROTOCOL_VERSION: '2025-11-25';
export declare const MCP_RESOURCE_SCHEME: 'optimai-agents';
/** Where remix links open unless a server names its own page. */
export declare const MCP_REMIX_URL: 'https://optimai.studio/agents';
export type McpIcon = { src: string; mimeType: 'image/svg+xml'; sizes: ['any'] };
export type McpJsonSchema = { type: 'object'; [keyword: string]: unknown };
export type McpToolDefinition = {
  name: string; title: string; description: string; icons?: McpIcon[];
  inputSchema: McpJsonSchema; outputSchema: McpJsonSchema;
  annotations: { readOnlyHint: true; destructiveHint: false; idempotentHint: boolean; openWorldHint: false };
};
export type McpPreparedRecipe = {
  templateId: string; runtime: string; workspace: AgentTemplate['workspace']; studioMode: string; localOperation?: string;
  values: Record<string, string | number>; prompt: string;
};
/** `url` is absent when `remixUrl` is null; `leftOut` names written settings the link does not carry. */
export type McpRemixLink = { token: string; url?: string; leftOut: string[] };
/** Accepted as is by `runRecipeBatch(plan, files)`; `maxFiles` is the most pictures one batch takes. */
export type McpBatchPlan = BatchPlan & { maxFiles: number };
export type McpPreparedResult = McpPreparedRecipe & { remix: McpRemixLink; batch?: McpBatchPlan };
export type McpRemixOptions = {
  /** The page that reads `?recipe=`. Default `MCP_REMIX_URL`; https, or http on this computer. `null` gives the token alone. */
  remixUrl?: string | null;
  /** Carry titles, subjects and other written settings too. Default false. */
  includeText?: boolean;
};
export type McpResource = { uri: string; name: string; title: string; mimeType: 'image/svg+xml' };
export type McpRecipeExport =
  | { type: 'resource_link'; uri: string; name: string; title: string; mimeType: 'image/svg+xml' }
  | { type: 'resource'; resource: { uri: string; mimeType: 'application/json'; text: string } };
/** `optimai.<id>` by default; `prefix` and `separator` (replacing `-`) customise it. Throws for unknown agents. */
export declare function mcpToolName(agent: AgentRef, options?: { prefix?: string; separator?: string }): string;
export declare function mcpToolIconSvg(agent: AgentRef): string;
export declare function mcpToolIcons(agent: AgentRef): McpIcon[];
export declare function mcpOutputSchema(agent: AgentRef, options?: { run?: boolean }): McpJsonSchema;
export declare function mcpToolDefinition(agent: AgentRef, options?: { name?: string; icons?: boolean; run?: boolean }): McpToolDefinition;
/** Sorted by name (code point order). `ids` limits the list. */
export declare function mcpToolDefinitions(options?: { ids?: readonly string[]; prefix?: string; separator?: string; icons?: boolean; run?: boolean }): McpToolDefinition[];
export declare function prepareMcpRecipe(agent: AgentRef, values?: Record<string, string | number>, brief?: string): McpPreparedRecipe;
export declare function mcpRemixLink(agent: AgentRef, values?: Record<string, string | number>, options?: McpRemixOptions): Promise<McpRemixLink>;
/** Null for agents that are not made from one picture. */
export declare function mcpBatchPlan(agent: AgentRef, values?: Record<string, string | number>): McpBatchPlan | null;
/** The prepared recipe plus its remix link and, where there is one, a batch plan: what the SDK's adapter returns. */
export declare function prepareMcpResult(agent: AgentRef, values?: Record<string, string | number>, brief?: string, options?: McpRemixOptions): Promise<McpPreparedResult>;
export declare function mcpArtworkUri(agent: AgentRef): string;
export declare function mcpArtworkId(uri: unknown): string | undefined;
export declare function mcpArtworkResources(): McpResource[];
export declare function mcpRecipeManifest(agent: AgentRef, values?: Record<string, string | number>, brief?: string): import('./index.d.mts').AgentManifest;
export declare function mcpRecipeExports(agent: AgentRef, values?: Record<string, string | number>, brief?: string): McpRecipeExport[];
