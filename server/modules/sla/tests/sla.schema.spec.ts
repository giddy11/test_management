import { PAUSABLE_SLA_STAGES, updateSlaSettingsSchema } from "../validators/sla.schema";

const target = { firstResponseHours: 4, resolutionHours: 24 };
const targets = { default: target, low: target, medium: target, high: target, critical: target };

describe("updateSlaSettingsSchema — pausedStatuses", () => {
  it("accepts every pausable stage at once (tickets, bugs and feature requests)", () => {
    const result = updateSlaSettingsSchema.safeParse({
      body: { targets, pausedStatuses: PAUSABLE_SLA_STAGES },
    });
    expect(PAUSABLE_SLA_STAGES.length).toBeGreaterThan(10);
    expect(result.success).toBe(true);
  });

  it("still rejects an issue's first stage", () => {
    for (const first of ["logged", "Open", "new"]) {
      const result = updateSlaSettingsSchema.safeParse({ body: { targets, pausedStatuses: [first] } });
      expect(result.success).toBe(false);
    }
  });
});
