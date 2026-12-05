// modules/sla/tests/escalationRecipients.spec.ts
// Who an SLA breach is sent to: the picked escalation contacts alone, or — with
// none picked — the people holding it up, with the SLA administrators as backup.

import { escalationRecipients } from "../domain/escalationRecipients";

const person = (id: string) => ({ id, name: id, email: `${id}@example.com`, firstName: id, external: false });

const assignee = person("assignee");
const contact = person("contact");
const admin = person("admin");

function loaders(contacts: ReturnType<typeof person>[], administrators = [admin]) {
  return {
    contacts: jest.fn().mockResolvedValue(contacts),
    administrators: jest.fn().mockResolvedValue(administrators),
  };
}

const ids = (people: { id: string }[]) => people.map((p) => p.id);

describe("escalationRecipients — contacts picked", () => {
  it.each([1, 2, 3])("tells only the contacts at level %i, not the assignee or administrators", async (level) => {
    const l = loaders([contact]);
    const recipients = await escalationRecipients({ level, holders: [assignee], ...l });
    expect(ids(recipients)).toEqual(["contact"]);
    expect(l.administrators).not.toHaveBeenCalled();
  });

  it("tells only the contacts when nobody is holding the issue", async () => {
    const l = loaders([contact]);
    expect(ids(await escalationRecipients({ level: 1, holders: [], ...l }))).toEqual(["contact"]);
    expect(l.administrators).not.toHaveBeenCalled();
  });

  it("tells a contact once, even if they are listed twice", async () => {
    const l = loaders([contact, contact]);
    expect(ids(await escalationRecipients({ level: 3, holders: [], ...l }))).toEqual(["contact"]);
  });
});

describe("escalationRecipients — no contacts picked (or none left in the organisation)", () => {
  it("reminds whoever is holding it up at level 1", async () => {
    const l = loaders([]);
    expect(ids(await escalationRecipients({ level: 1, holders: [assignee], ...l }))).toEqual(["assignee"]);
    expect(l.administrators).not.toHaveBeenCalled();
  });

  it("tells the administrators at level 1 when nobody is holding it", async () => {
    expect(ids(await escalationRecipients({ level: 1, holders: [], ...loaders([]) }))).toEqual(["admin"]);
  });

  it.each([2, 3])("adds the administrators at level %i", async (level) => {
    expect(ids(await escalationRecipients({ level, holders: [assignee], ...loaders([]) }))).toEqual([
      "assignee",
      "admin",
    ]);
  });

  it("does not tell an administrator twice when they are also the assignee", async () => {
    const l = loaders([], [admin]);
    expect(ids(await escalationRecipients({ level: 2, holders: [admin], ...l }))).toEqual(["admin"]);
  });
});
