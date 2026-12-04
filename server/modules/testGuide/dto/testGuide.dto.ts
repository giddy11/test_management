// modules/testGuide/dto/testGuide.dto.ts
// What the testing-guide endpoints return.
import type { CheckRow, GuideListRow, GuideRow } from "../repositories/testGuide.repository";

// How far a tester is through the steps they were given.
export interface AssigneeProgressDTO {
  done: number;
  issues: number;
  total: number;
}

export interface GuideAssigneeDTO {
  userId: string;
  name: string;
  sectionIds: string[] | null; // null: the whole guide
  dueDate: string | null; // YYYY-MM-DD
  progress: AssigneeProgressDTO;
}

// myProgress is set when the caller is one of the guide's testers.
// canEdit: whether the caller may edit or delete this guide.
export type TestGuideListItemDTO = GuideListRow & { myProgress: AssigneeProgressDTO | null; canEdit: boolean };

export interface TestGuidePermissionsDTO {
  canEdit: boolean; // change title/content, delete
  canManage: boolean; // publish / unpublish, see everyone's progress
  canAssign: boolean; // choose who tests this guide
  canTick: boolean; // mark checks done / issue
}

export interface TestGuideDetailDTO extends GuideRow {
  myChecks: CheckRow[];
  assignees: GuideAssigneeDTO[];
  permissions: TestGuidePermissionsDTO;
}

export function toDetailDTO(
  guide: GuideRow,
  myChecks: CheckRow[],
  validCheckIds: Set<string>,
  assignees: GuideAssigneeDTO[],
  permissions: TestGuidePermissionsDTO
): TestGuideDetailDTO {
  // Ticks on checks that no longer exist (the guide was re-uploaded with a
  // different structure) are kept in the table but not shown.
  return { ...guide, myChecks: myChecks.filter((c) => validCheckIds.has(c.checkId)), assignees, permissions };
}
