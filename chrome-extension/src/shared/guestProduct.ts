// src/shared/guestProduct.ts
// "Which product is this about?" for a customer reporting without an account
// (shared/guest.ts): found from the site they're on, or from the product's
// feedback link pasted once. Used by the popup, the side panel and the report page.
import { errorText } from "./api";
import { clear, h } from "./dom";
import { type GuestProduct, findProduct, forgetProduct, useProductLink } from "./guest";

export function productBox(url: string | undefined, onChange: (p: GuestProduct | null) => void): HTMLElement {
  const box = h("div", { class: "card soft stack" });

  const showFound = (p: GuestProduct) => {
    clear(
      box,
      h(
        "div",
        { class: "row between" },
        h("div", {}, h("div", { class: "muted small" }, "Your report goes to"), h("strong", {}, p.projectName), p.clientCompanyName ? h("div", { class: "muted small" }, `through ${p.clientCompanyName}`) : null),
        h(
          "button",
          {
            class: "link small",
            onclick: async () => {
              await forgetProduct(url);
              showAsk(null);
              onChange(null);
            },
          },
          "Not this product?"
        )
      ),
      p.extensionReports ? null : h("div", { class: "notice warn small" }, `${p.projectName}'s team hasn't switched on AI help for reports from the extension, so you'll write it yourself. It still reaches them.`)
    );
    onChange(p);
  };

  const showAsk = (problem: string | null) => {
    const link = h("input", { type: "text", placeholder: "Paste the product's feedback link" });
    const status = h("div");
    const use: HTMLButtonElement = h("button", { class: "primary" }, "Use this link");
    const go = async () => {
      clear(status);
      use.disabled = true;
      try {
        showFound(await useProductLink(link.value, url));
      } catch (e) {
        use.disabled = false;
        status.append(h("div", { class: "notice bad small" }, errorText(e)));
      }
    };
    use.addEventListener("click", () => void go());
    link.addEventListener("keydown", (e) => e.key === "Enter" && void go());
    clear(
      box,
      h("strong", {}, "Which product is this about?"),
      h("div", { class: "muted small" }, "We couldn't tell from this page. Paste the feedback link the product's team gave you (it ends in a long code). You only do this once."),
      problem ? h("div", { class: "notice warn small" }, problem) : null,
      h("div", { class: "row" }, link, use),
      status
    );
  };

  clear(box, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Finding the product…"));
  void findProduct(url)
    .then((p) => (p ? showFound(p) : (showAsk(null), onChange(null))))
    .catch((e) => (showAsk(errorText(e)), onChange(null)));
  return box;
}
