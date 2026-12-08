// components/legal/operator.tsx — the deployment-specific details both legal
// documents depend on, in one place.
//
// ─────────────────────────────────────────────────────────────────────────────
// BEFORE PUBLISHING
//   1. The company name, registered office, governing law and regulator below
//      are filled in. Other details (pricing, notice period, export window,
//      liability floor, hosting regions) are still <Placeholder>s in terms.tsx
//      and privacy.tsx — grep for "Placeholder" to find them. They render as
//      dashed amber chips, so an unfinished document is obvious at a glance.
//   2. Have both documents reviewed by a qualified lawyer in your jurisdiction.
//      They are drafted from what this codebase actually does, but they are not
//      legal advice and have not been reviewed.
//   3. Re-check the sub-processor table in privacy.tsx against your live
//      deployment whenever infrastructure changes.
// ─────────────────────────────────────────────────────────────────────────────
/** Product name, as used throughout both documents. */
export const PRODUCT_NAME = "ServiceDesk4u"

/** Kept in sync manually — shown in both documents' title bands. */
export const LAST_UPDATED = "25 August 2026"
/** The Privacy Policy changed on its own (the browser extension section, Chrome and Edge). */
export const PRIVACY_LAST_UPDATED = "8 December 2026"
export const EFFECTIVE_DATE = "25 August 2026"

// Where privacy requests and legal notices go. The overview deck gives one
// support address for everything; split these out if you set up dedicated
// privacy and legal inboxes.
export const PRIVACY_EMAIL = "support@thegrowthplug.com"
export const LEGAL_EMAIL = "support@thegrowthplug.com"
export const SUPPORT_EMAIL = "support@thegrowthplug.com"

/** The legal entity behind this deployment. */
export const COMPANY_NAME = "The GrowthPlug Limited"

export function LegalEntity() {
  return <>{COMPANY_NAME}</>
}

/** Registered office, for notices and for data-protection correspondence. */
export const REGISTERED_ADDRESS = "80 Ashton Road, Denton, Manchester, M34 3JF, United Kingdom"

export function RegisteredAddress() {
  return <>{REGISTERED_ADDRESS}</>
}

/** Governing law and the courts with exclusive jurisdiction. */
export const JURISDICTION = "England and Wales"

export function Jurisdiction() {
  return <>{JURISDICTION}</>
}

/** Supervisory authority a data subject may complain to: the UK regulator. */
export function SupervisoryAuthority() {
  return (
    <>
      the{" "}
      <a href="https://ico.org.uk" target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
        UK Information Commissioner&rsquo;s Office (ICO)
      </a>
    </>
  )
}
