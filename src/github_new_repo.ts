import "dotenv/config";
import { Composio } from "@composio/core";
import { GoogleProvider } from "@composio/google";
import { GoogleGenAI } from "@google/genai";

const COMPOSIO_API_KEY = process.env.COMPOSIO_API_KEY!;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const GITHUB_AUTH_CONFIG_ID = process.env.GITHUB_AUTH_CONFIG_ID!;
const USER_ID = process.env.USER_ID!;

const composio = new Composio({ apiKey: COMPOSIO_API_KEY, provider: new GoogleProvider() });
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

function sanitizeTool(tool: any): any {
  if (Array.isArray(tool)) return tool.map(sanitizeTool);
  if (tool && typeof tool === "object") {
    const clean: any = {};
    for (const key of Object.keys(tool)) {
      if (key === "examples") continue;
      clean[key] = sanitizeTool(tool[key]);
    }
    return clean;
  }
  return tool;
}

async function ensureGitHubConnection(userId: string, authConfigId: string): Promise<string> {
  // reuse connection if exists: similar to Gmail logic
  const res = await composio.connectedAccounts.list({ userId } as any);
  const existing = Array.isArray(res) ? res : res?.items ?? [];
  const existingGithub = existing.find((c: any) => c.provider === "github" && (c.status === "connected" || c.status === "active"));
  if (existingGithub) return existingGithub.id;

  const connection = await composio.connectedAccounts.initiate(userId, authConfigId, { allowMultiple: true });
  console.log("Visit this URL to authenticate GitHub:", connection.redirectUrl);
  await connection.waitForConnection(60000);
  const connected = await composio.connectedAccounts.get(connection.id);
  return connected.id;
}

export async function createGitHubRepo(repoName: string, repoDesc: string, isPrivate = false) {
  await ensureGitHubConnection(USER_ID, GITHUB_AUTH_CONFIG_ID);

  const rawTool = await composio.tools.get(USER_ID, "GITHUB_CREATE_A_REPOSITORY_FOR_THE_AUTHENTICATED_USER");
  const toolDeclaration = sanitizeTool(rawTool);

  const response = await ai.models.generateContent({
    model: "gemini-2.0-flash-001",
    contents: `Create a new GitHub repository named "${repoName}" with description "${repoDesc}" and privacy ${isPrivate ? "private" : "public"}.`,
    config: { tools: [{ functionDeclarations: toolDeclaration }] },
  });

  const call = response.functionCalls?.[0];
  if (!call) { console.log("No function call:", response.text ?? response); return; }

  const result = await composio.provider.executeToolCall(USER_ID, { name: call.name ?? "", args: call.args ?? {} });
  console.log("Repo creation result:", result);
}