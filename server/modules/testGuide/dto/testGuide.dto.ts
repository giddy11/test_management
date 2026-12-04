// modules/testGuide/dto/testGuide.dto.ts
// What the testing-guide endpoints return.
import type { CheckRow, GuideListRow, GuideRow } from "../repositories/testGuide.repository";

export type TestGuideListItemDTO = GuideListRow;

export interface TestGuidePermissionsDTO {
  canEdit: boolean; // change title/content, delete
  canManage: boolean; // publish / unpublish, see everyone's progress
  canTick: boolean; // mark checks done / issue
}

export interface TestGuideDetailDTO extends GuideRow {
  myChecks: CheckRow[];
  permissions: TestGuidePermissionsDTO;
}

export function toDetailDTO(
  guide: GuideRow,
  myChecks: CheckRow[],
  validCheckIds: Set<string>,
  permissions: TestGuidePermissionsDTO
): TestGuideDetailDTO {
  // Ticks on checks that no longer exist (the guide was re-uploaded with a
  // different structure) are kept in the table but not shown.
  return { ...guide, myChecks: myChecks.filter((c) => validCheckIds.has(c.checkId)), permissions };
}
