// src/shared/signin.ts
// The sign-in form, used by the popup, the side panel and the report page.
// Email and password, like the VS Code extension. Accounts that only use
// Google sign-in have no password and can't sign in here yet.
import { errorText, signIn, storedEmail } from "./api";
import { h } from "./dom";
import { endpoints } from "./settings";

export async function signInForm(onDone: () => void): Promise<HTMLElement> {
  const { apiUrl, environment } = await endpoints();
  const email = h("input", { type: "email", autocomplete: "username", required: true, value: (await storedEmail(apiUrl)) ?? "" });
  const password = h("input", { type: "password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary block" }, "Sign in");

  const form = h(
    "form",
    {
      class: "stack",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        submit.disabled = true;
        submit.textContent = "Signing in…";
        error.classList.add("hidden");
        try {
          await signIn(email.value.trim(), password.value);
          onDone();
        } catch (err) {
          error.textContent = errorText(err);
          error.classList.remove("hidden");
          submit.disabled = false;
          submit.textContent = "Sign in";
        }
      },
    },
    h("h2", {}, "Sign in to ServiceDesk4u"),
    environment === "test" ? h("div", { class: "notice warn" }, `Test environment: ${apiUrl}`) : null,
    h("label", { class: "field" }, "Email", email),
    h("label", { class: "field" }, "Password", password),
    error,
    submit,
    h(
      "p",
      { class: "muted small" },
      "Use your ServiceDesk4u email and password. Accounts that only sign in with Google can't sign in here yet. ",
      h("a", { onclick: () => chrome.runtime.openOptionsPage() }, "Settings")
    )
  );
  queueMicrotask(() => (email.value ? password : email).focus());
  return form;
}
