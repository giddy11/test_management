// modules/ai/entities/aiSettings.entity.ts
// An organisation's AI settings — one row per org, absent means defaults.
// metered: when true, AI requests on the organisation's key are taken out of
// each person's token balance (what the provider reports as used). Off by
// default — AI on the organisation's key is then free, as before.
// (The old credit_prices column is no longer read.)
import { EntitySchema } from "typeorm";

export interface AiSettings {
  organizationId: string;
  metered: boolean;
  updatedById: string | null;
  updatedAt: Date;
}

const AiSettings = new EntitySchema<AiSettings>({
  name: "AiSettings",
  tableName: "ai_settings",
  columns: {
    organizationId: { name: "organization_id", type: "uuid", primary: true },
    metered: { name: "metered", type: "boolean", default: false },
    updatedById: { name: "updated_by_id", type: "uuid", nullable: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
  },
});

export { AiSettings };
