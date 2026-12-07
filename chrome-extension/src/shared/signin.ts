// src/shared/signin.ts
// The sign-in form, used by the popup, the side panel and the report page.
// Email and password, or through the web app (works with Google sign-in):
// the web app hands the extension a session of its own (background/connect.ts).
import { errorText, signIn, storedEmail } from "./api";
import { send } from "./messages";
import { h } from "./dom";
import { openSettings } from "./openSettings";
import { endpoints } from "./settings";

export async function signInForm(onDone: () => void): Promise<HTMLElement> {
  const { apiUrl, environment } = await endpoints();
  const email = h("input", { type: "email", autocomplete: "username", required: true, value: (await storedEmail(apiUrl)) ?? "" });
  const password = h("input", { type: "password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary block" }, "Sign in");
  const web = h("button", { type: "button", class: "block" }, h("img", { src: "icons/icon16.png", alt: "" }), "Sign in with the ServiceDesk4u website");
  const webNote = h("div", { class: "notice info hidden" });
  web.addEventListener("click", async () => {
    web.disabled = true;
    const reply = await send({ type: "auth:web" });
    web.disabled = false;
    webNote.textContent = reply.ok ? "Finish signing in in the tab that just opened. This updates by itself once you're in." : reply.error ?? "Couldn't open the website.";
    webNote.classList.remove("hidden");
  });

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
    h("div", { class: "or" }, "or"),
    web,
    webNote,
    h(
      "p",
      { class: "muted small" },
      "Sign in with Google? Use the website button: it signs you in the usual way and connects the extension. ",
      h("a", { onclick: () => void openSettings() }, "Settings")
    )
  );
  queueMicrotask(() => (email.value ? password : email).focus());
  return form;
}
