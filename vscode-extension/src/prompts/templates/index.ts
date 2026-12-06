// templates/index.ts — the categories, in the order they are offered.
// To add a category: write its template next to these, add its id to
// CategoryId (types.ts) and list it here. Nothing else needs to know.
import type { CategoryId, CategoryInfo } from "../types";
import type { CategoryDef } from "../template";
import { bugFix } from "./bugFix";
import { newFeature } from "./newFeature";
import { refactor } from "./refactor";
import { codeReview } from "./codeReview";
import { performance } from "./performance";
import { testing } from "./testing";
import { documentation } from "./documentation";
import { explain } from "./explain";
import { database } from "./database";
import { custom } from "./custom";

export const CATEGORY_LIST: CategoryDef[] = [bugFix, newFeature, refactor, codeReview, performance, testing, documentation, explain, database, custom];

export const CATEGORIES = Object.fromEntries(CATEGORY_LIST.map((c) => [c.id, c])) as Record<CategoryId, CategoryDef>;

// What the view needs to draw the category picker and each form.
export const CATEGORY_INFO: CategoryInfo[] = CATEGORY_LIST.map(({ id, label, description, icon, fields }) => ({ id, label, description, icon, fields }));
