import "dotenv/config";
import { Composio } from "@composio/core";
import { GoogleProvider } from "@composio/google";
import { GoogleGenAI } from "@google/genai";

const COMPOSIO_API_KEY = process.env.COMPOSIO_API_KEY!;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const GMAIL_AUTH_CONFIG_ID = process.env.GMAIL_AUTH_CONFIG_ID!;
const USER_ID = process.env.USER_ID!;

const composio = new Composio({ apiKey: COMPOSIO_API_KEY, provider: new GoogleProvider() });
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// Remove fields Gemini rejects from Composio tool objects
function sanitizeTool(tool: any): any {
  if (Array.isArray(tool)) return tool.map(sanitizeTool);
  if (tool && typeof tool === "object") {
    const clean: any = {};
    for (const key of Object.keys(tool)) {
      if (["examples", "file_uploadable", "schema", "required", "type_id", "display_name", "example", "category", "tool_id"].includes(key)) {
        continue;
      }
      clean[key] = sanitizeTool(tool[key]);
    }
    return clean;
  }
  return tool;
}

async function ensureGmailConnection(userId: string, authConfigId: string): Promise<string> {
  // Check existing connections
  let existing: any[] = [];
  try {
    const res = await composio.connectedAccounts.list({ userId } as any);
    existing = Array.isArray(res) ? res : res?.items ?? [];
  } catch {
    existing = [];
  }

  const connected = existing.find((c: any) => (c.provider === "google" || c.provider === "gmail") && (c.status === "connected" || c.status === "active"));
  if (connected) {
    console.log("Reusing existing Gmail connection:", connected.email ?? connected.id);
    return connected.id;
  }

  // Initiate Composio-hosted OAuth
  const connectionRequest = await composio.connectedAccounts.initiate(userId, authConfigId, { allowMultiple: false });
  console.log("Visit this URL to authenticate Gmail:", connectionRequest.redirectUrl);

  // Wait sufficiently long for the user to finish OAuth in the browser
  await connectionRequest.waitForConnection(60000);

  const connectedAccount = await composio.connectedAccounts.get(connectionRequest.id);
  console.log("Gmail connected as:", connectedAccount.email ?? connectedAccount.id);
  return connectedAccount.id;
}

export async function sendEmail(recipient: string, subject: string, body: string) {
  await ensureGmailConnection(USER_ID, GMAIL_AUTH_CONFIG_ID);

  // Fetch only the specific Gmail tool for sending mail
  const rawTool = await composio.tools.get(USER_ID, "GMAIL_SEND_EMAIL");
  const sanitized = sanitizeTool(rawTool);

  // Ask Gemini to plan a function call
  const response = await ai.models.generateContent({
    model: "gemini-2.0-flash-001",
    contents: `Send an email to ${recipient} with subject "${subject}" and body:\n\n${body}`,
    config: { tools: [{ functionDeclarations: sanitized }] },
  });

  const call = response.functionCalls?.[0];
  if (!call) {
    console.log("Gemini did not generate a function call. Text:", response.text ?? response);
    return;
  }

  // Execute the planned call via Composio provider for this user
  const result = await composio.provider.executeToolCall(USER_ID, { name: call.name ?? "", args: call.args ?? {} });
  console.log("Email send result:", result);
}