// docs/testing/dev-inspect-practice/src/practice.ts
// The practice page's script, for the Dev Inspect testing guide
// (docs/Dev_Inspect_Testing_Guide.pdf). It is built minified, with a source
// map, into ../dist/app.min.js (node build.mjs), so the stack frames of its
// errors need the map to show these lines. Every button does one thing the
// guide checks: an error, a failed request, a click that does nothing...

// ── Errors (FR-409, FR-424) ───────────────────────────────────────────────────

interface Customer {
  id: number
  email: string
}

function readCustomer(raw: string): Customer {
  const data = JSON.parse(raw) as { customer: Customer }
  return data.customer
}

// Throws "Cannot read properties of null (reading 'email')": the profile came back without a customer.
function emailOf(raw: string): string {
  const customer = readCustomer(raw)
  return customer.email.toLowerCase()
}

function loadProfile(): void {
  const email = emailOf('{"customer": null}')
  document.getElementById("profile-email")!.textContent = email
}

function throwOnce(): void {
  loadProfile()
}

function throwFiveTimes(): void {
  for (let i = 0; i < 5; i++) setTimeout(loadProfile, i * 150)
}

// ── Requests (FR-409, FR-415, FR-422, FR-417) ────────────────────────────────

async function saveCustomer(): Promise<void> {
  const status = document.getElementById("save-status")!
  status.textContent = "Saving…"
  const res = await fetch("/api/customers/12", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "ada@example.com", name: "Ada Obi" }),
  })
  status.textContent = res.ok ? "Saved." : "" // the bug: a failure says nothing
}

async function loadCustomers(): Promise<void> {
  const res = await fetch("/api/customers")
  const list = (await res.json()) as Customer[]
  const box = document.getElementById("customers")!
  box.replaceChildren(...list.map((c) => Object.assign(document.createElement("li"), { textContent: c.email })))
}

// A request the page makes every 3 seconds whether anyone clicks or not.
function startPolling(): void {
  setInterval(() => void fetch("/api/ping").catch(() => undefined), 3000)
}

// ── Clicks (FR-417, FR-424 follow-ups) ───────────────────────────────────────

// The dead click: the listener runs, but nothing is sent and nothing changes.
function handleSaveEmail(): void {
  const input = document.getElementById("email") as HTMLInputElement
  void input.value.trim()
}

function openEditDialog(): void {
  const dialog = document.createElement("div")
  dialog.setAttribute("role", "dialog")
  dialog.className = "dialog"
  dialog.innerHTML = "<strong>Edit customer</strong><p>A dialog opened by the click.</p>"
  const close = Object.assign(document.createElement("button"), { textContent: "Close", type: "button" })
  close.addEventListener("click", function closeDialog() {
    dialog.remove()
  })
  dialog.append(close)
  document.body.append(dialog)
}

// A button with a ripple: a short-lived element that comes and goes on press.
function addRipple(this: HTMLElement): void {
  const ripple = document.createElement("span")
  ripple.className = "ripple"
  this.append(ripple)
  setTimeout(() => ripple.remove(), 400)
}

function handleRippleClick(): void {
  // nothing: only the ripple moves
}

// Something that changes on its own all the time: not a click's doing.
function startClock(): void {
  const clock = document.getElementById("clock")!
  setInterval(() => (clock.textContent = new Date().toLocaleTimeString()), 500)
}

// ── Wiring ───────────────────────────────────────────────────────────────────

function on(id: string, handler: (this: HTMLElement, e: Event) => void, type = "click"): void {
  document.getElementById(id)?.addEventListener(type, handler)
}

on("throw-once", throwOnce)
on("throw-five", throwFiveTimes)
on("save-customer", () => void saveCustomer())
on("load-customers", () => void loadCustomers())
on("save-email", handleSaveEmail)
on("open-dialog", openEditDialog)
on("ripple", addRipple, "pointerdown")
on("ripple", handleRippleClick)
startPolling()
startClock()
