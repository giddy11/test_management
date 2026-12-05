// src/vscode/projectPlaces.ts
// The project for the code folder, picked from its git remotes
// (src/agent/projectPlaces.ts), and the question asked before the agent sends
// code to the AI or files anything for a project that lists other repositories.
import * as vscode from "vscode";
import { repoWarning, type PlacedProject } from "../agent/projectPlaces";

export { pickProject, projectForFolder, type PlacedProject } from "../agent/projectPlaces";

// Asks before working for a project that lists other repositories. true = go ahead.
export async function confirmRepo(project: PlacedProject | undefined, folder: string): Promise<boolean> {
  const warning = await repoWarning(project, folder);
  if (!warning) return true;
  const go = "Continue anyway";
  const choice = await vscode.window.showWarningMessage(
    "Is this the right project?",
    { modal: true, detail: `${warning}\n\nPick the project for this code in the panel, or ask a team lead to add this repository to the project in ServiceDesk4u.` },
    go
  );
  return choice === go;
}
