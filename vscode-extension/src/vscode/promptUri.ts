// src/vscode/promptUri.ts — "Open in VS Code" from ServiceDesk4u's Prompt
// Studio (FR-20261208-422). The web app and the Chrome extension open a
// vscode:// link with an agent prompt (see ../prompts/promptUri.ts); this opens
// it in a new Markdown editor, so the developer reads it (and can edit it)
// first, then offers to put it in the editor's chat (Copilot Chat, or whatever
// agent answers VS Code's chat) or copy it for Claude Code, Cursor or Windsurf.
// Any web page can open such a link, so nothing is sent without a click, and
// the chat gets the text without submitting it.
//
// VS Code allows one link handler per extension, so this one also takes the
// log inspectors' "open this stack frame" links (/open, FR-20261208-424).
import * as vscode from "vscode";
import { parsePromptUri, promptTitle } from "../prompts/promptUri";
import { OpenLocationHandler } from "./openLocation";

export class PromptUriHandler implements vscode.UriHandler {
  private readonly openLocation: OpenLocationHandler;

  constructor(private readonly log: vscode.OutputChannel) {
    this.openLocation = new OpenLocationHandler(log);
  }

  async handleUri(uri: vscode.Uri): Promise<void> {
    if (await this.openLocation.handle(uri)) return;
    const link = parsePromptUri(uri.path, uri.query);
    if (!link) {
      this.log.appendLine(`Ignored a link that isn't a ServiceDesk4u prompt: ${uri.path}`);
      void vscode.window.showWarningMessage("ServiceDesk4u: that link didn't carry a prompt this extension can open.");
      return;
    }
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: `${link.text}\n` });
    await vscode.window.showTextDocument(doc, { preview: false });

    const pick = await vscode.window.showInformationMessage(
      `ServiceDesk4u: "${promptTitle(link)}" is open. Read it (edit it if you like), then send it to your coding agent.`,
      "Put in chat",
      "Copy"
    );
    // What's in the editor when the button is pressed, edits included.
    const text = doc.isClosed ? link.text : doc.getText().trim();
    if (pick === "Copy") {
      await vscode.env.clipboard.writeText(text);
      vscode.window.setStatusBarMessage("ServiceDesk4u: prompt copied to the clipboard", 3000);
    } else if (pick === "Put in chat") {
      try {
        // isPartialQuery: fill the chat box and leave sending to the developer.
        await vscode.commands.executeCommand("workbench.action.chat.open", { query: text, isPartialQuery: true });
      } catch (e) {
        this.log.appendLine(`Couldn't open the chat: ${e instanceof Error ? e.message : String(e)}`);
        await vscode.env.clipboard.writeText(text);
        void vscode.window.showInformationMessage("ServiceDesk4u: this VS Code has no chat to put it in, so the prompt was copied. Paste it into your agent.");
      }
    }
  }
}
