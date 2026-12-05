// src/shared/work.ts
// Where things open in the web app (the same paths as the web app's own
// lib/myWorkLinks.ts), and asking the side panel to show a guide.
import type { WorkItem, WorkKind } from "./types";

export const KIND_ICON: Record<WorkKind, string> = {
  ticket: "🎫",
  bug: "🐞",
  feature_request: "💡",
  it_request: "🖥️",
  guide: "📋",
};

export const KIND_LABEL: Record<WorkKind, string> = {
  ticket: "Ticket",
  bug: "Bug",
  feature_request: "Feature request",
  it_request: "IT request",
  guide: "Testing guide",
};

export function workItemPath(item: Pick<WorkItem, "kind" | "id" | "code" | "projectId">): string {
  switch (item.kind) {
    case "ticket":
      return `/all-feedback?q=${encodeURIComponent(item.code ?? "")}`;
    case "bug":
      return `/projects/${item.projectId}/bugs/${item.id}`;
    case "feature_request":
      return `/projects/${item.projectId}/feature-requests/${item.id}`;
    case "it_request":
      return `/requests/${item.id}`;
    case "guide":
      return `/projects/${item.projectId}/guides/${item.id}`;
  }
}

export const guidePath = (projectId: string, guideId: string) => `/projects/${projectId}/guides/${guideId}`;
export const bugPath = (projectId: string, bugId: string) => `/projects/${projectId}/bugs/${bugId}`;

// The side panel reads this on load and whenever it changes.
export const OPEN_GUIDE_KEY = "sidepanel:openGuide";

export interface OpenGuideRequest {
  guideId: string;
  projectId: string;
  at: number;
}

// The report page sets this after linking a bug to a guide step, so an open
// side panel reloads that guide and shows the link.
// { tab, at }: the popup asking the side panel to show one of its tabs.
export const SHOW_TAB_KEY = "sidepanel:showTab";

export const GUIDE_CHANGED_KEY = "sidepanel:guideChanged";

// Must be called straight from a click: chrome.sidePanel.open needs the
// user's gesture, so it runs before anything is awaited.
export function openSidePanel(windowId: number, guide?: { guideId: string; projectId: string }): Promise<void> {
  const opening = chrome.sidePanel.open({ windowId });
  if (guide) void chrome.storage.session.set({ [OPEN_GUIDE_KEY]: { ...guide, at: Date.now() } satisfies OpenGuideRequest });
  return opening;
}
