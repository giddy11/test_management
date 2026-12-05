// modules/sla/domain/escalationRecipients.ts
// Who hears about an SLA breach at a given escalation level.
//
//   escalation contacts picked   only they, at every level. The people holding the
//                                issue and the SLA administrators are not told, so
//                                an organisation decides exactly who gets breach alerts.
//   none picked (or none of them level 1: whoever is holding it up, or the SLA
//   still in the organisation)   administrators when nobody is (and for feature
//                                requests); levels 2 and 3: the same people plus the
//                                SLA administrators, so a breach never goes unseen.
//
// The people lists are loaders, so a sweep only queries the ones it ends up needing.
import type { SlaPerson } from "../repositories/slaEscalation.repository";

export interface EscalationAudience {
  level: number;
  holders: SlaPerson[];
  contacts: () => Promise<SlaPerson[]>;
  administrators: () => Promise<SlaPerson[]>;
}

export async function escalationRecipients({
  level,
  holders,
  contacts,
  administrators,
}: EscalationAudience): Promise<SlaPerson[]> {
  const picked = await contacts();
  if (picked.length) return dedupe(picked);

  const first = holders.length ? holders : await administrators();
  const extra = level >= 2 ? await administrators() : [];
  return dedupe([...first, ...extra]);
}

function dedupe(people: SlaPerson[]): SlaPerson[] {
  const seen = new Set<string>();
  return people.filter((p) => !seen.has(p.id) && !!seen.add(p.id));
}
