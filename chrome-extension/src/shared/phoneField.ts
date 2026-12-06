// src/shared/phoneField.ts
// A phone number field with a searchable country-code dropdown, for the
// customer report (report/guest.ts). Gives the number as E.164 ("+2348012345678"),
// which is what the server's public ticket form takes.
import { clear, h } from "./dom";

// ISO code, name, dial code. Plain letters rather than flag emoji: Windows
// doesn't draw those.
const RAW =
  "AF:Afghanistan:93|AL:Albania:355|DZ:Algeria:213|AS:American Samoa:1684|AD:Andorra:376|AO:Angola:244|AI:Anguilla:1264|AG:Antigua and Barbuda:1268|AR:Argentina:54|AM:Armenia:374|AW:Aruba:297|AU:Australia:61|AT:Austria:43|AZ:Azerbaijan:994|BS:Bahamas:1242|BH:Bahrain:973|BD:Bangladesh:880|BB:Barbados:1246|BY:Belarus:375|BE:Belgium:32|BZ:Belize:501|BJ:Benin:229|BM:Bermuda:1441|BT:Bhutan:975|BO:Bolivia:591|BA:Bosnia and Herzegovina:387|BW:Botswana:267|BR:Brazil:55|VG:British Virgin Islands:1284|BN:Brunei:673|BG:Bulgaria:359|BF:Burkina Faso:226|BI:Burundi:257|KH:Cambodia:855|CM:Cameroon:237|CA:Canada:1|CV:Cape Verde:238|KY:Cayman Islands:1345|CF:Central African Republic:236|TD:Chad:235|CL:Chile:56|CN:China:86|CO:Colombia:57|KM:Comoros:269|CG:Congo:242|CD:DR Congo:243|CR:Costa Rica:506|CI:Côte d'Ivoire:225|HR:Croatia:385|CU:Cuba:53|CY:Cyprus:357|CZ:Czechia:420|DK:Denmark:45|DJ:Djibouti:253|DM:Dominica:1767|DO:Dominican Republic:1809|EC:Ecuador:593|EG:Egypt:20|SV:El Salvador:503|GQ:Equatorial Guinea:240|ER:Eritrea:291|EE:Estonia:372|SZ:Eswatini:268|ET:Ethiopia:251|FJ:Fiji:679|FI:Finland:358|FR:France:33|GA:Gabon:241|GM:Gambia:220|GE:Georgia:995|DE:Germany:49|GH:Ghana:233|GI:Gibraltar:350|GR:Greece:30|GL:Greenland:299|GD:Grenada:1473|GU:Guam:1671|GT:Guatemala:502|GN:Guinea:224|GW:Guinea-Bissau:245|GY:Guyana:592|HT:Haiti:509|HN:Honduras:504|HK:Hong Kong:852|HU:Hungary:36|IS:Iceland:354|IN:India:91|ID:Indonesia:62|IR:Iran:98|IQ:Iraq:964|IE:Ireland:353|IL:Israel:972|IT:Italy:39|JM:Jamaica:1876|JP:Japan:81|JO:Jordan:962|KZ:Kazakhstan:7|KE:Kenya:254|KW:Kuwait:965|KG:Kyrgyzstan:996|LA:Laos:856|LV:Latvia:371|LB:Lebanon:961|LS:Lesotho:266|LR:Liberia:231|LY:Libya:218|LI:Liechtenstein:423|LT:Lithuania:370|LU:Luxembourg:352|MO:Macao:853|MG:Madagascar:261|MW:Malawi:265|MY:Malaysia:60|MV:Maldives:960|ML:Mali:223|MT:Malta:356|MR:Mauritania:222|MU:Mauritius:230|MX:Mexico:52|MD:Moldova:373|MC:Monaco:377|MN:Mongolia:976|ME:Montenegro:382|MS:Montserrat:1664|MA:Morocco:212|MZ:Mozambique:258|MM:Myanmar:95|NA:Namibia:264|NP:Nepal:977|NL:Netherlands:31|NZ:New Zealand:64|NI:Nicaragua:505|NE:Niger:227|NG:Nigeria:234|MK:North Macedonia:389|NO:Norway:47|OM:Oman:968|PK:Pakistan:92|PS:Palestine:970|PA:Panama:507|PG:Papua New Guinea:675|PY:Paraguay:595|PE:Peru:51|PH:Philippines:63|PL:Poland:48|PT:Portugal:351|PR:Puerto Rico:1787|QA:Qatar:974|RO:Romania:40|RU:Russia:7|RW:Rwanda:250|KN:Saint Kitts and Nevis:1869|LC:Saint Lucia:1758|VC:Saint Vincent:1784|WS:Samoa:685|SM:San Marino:378|ST:São Tomé and Príncipe:239|SA:Saudi Arabia:966|SN:Senegal:221|RS:Serbia:381|SC:Seychelles:248|SL:Sierra Leone:232|SG:Singapore:65|SK:Slovakia:421|SI:Slovenia:386|SB:Solomon Islands:677|SO:Somalia:252|ZA:South Africa:27|KR:South Korea:82|SS:South Sudan:211|ES:Spain:34|LK:Sri Lanka:94|SD:Sudan:249|SR:Suriname:597|SE:Sweden:46|CH:Switzerland:41|SY:Syria:963|TW:Taiwan:886|TJ:Tajikistan:992|TZ:Tanzania:255|TH:Thailand:66|TL:Timor-Leste:670|TG:Togo:228|TO:Tonga:676|TT:Trinidad and Tobago:1868|TN:Tunisia:216|TR:Turkey:90|TM:Turkmenistan:993|TC:Turks and Caicos:1649|UG:Uganda:256|UA:Ukraine:380|AE:United Arab Emirates:971|GB:United Kingdom:44|US:United States:1|UY:Uruguay:598|UZ:Uzbekistan:998|VU:Vanuatu:678|VE:Venezuela:58|VN:Vietnam:84|YE:Yemen:967|ZM:Zambia:260|ZW:Zimbabwe:263";

interface Country {
  iso: string;
  name: string;
  dial: string;
}
const COUNTRIES: Country[] = RAW.split("|").map((s) => {
  const [iso, name, dial] = s.split(":") as [string, string, string];
  return { iso, name, dial };
});
const PREFERRED = new Set(["US", "RU"]); // which country a shared dial code means
const byIso = (iso: string) => COUNTRIES.find((c) => c.iso === iso);

// "+2348012345678" → the country (longest dial code that fits) and the rest.
function split(e164: string): { country: Country; national: string } | null {
  const digits = e164.replace(/\D/g, "");
  for (let len = 4; len >= 1; len--) {
    const hits = COUNTRIES.filter((c) => c.dial === digits.slice(0, len));
    const hit = hits.find((c) => PREFERRED.has(c.iso)) ?? hits[0];
    if (hit) return { country: hit, national: digits.slice(len) };
  }
  return null;
}

function guessCountry(): Country {
  for (const lang of navigator.languages ?? [navigator.language]) {
    const region = lang.split("-")[1]?.toUpperCase();
    const c = region ? byIso(region) : undefined;
    if (c) return c;
  }
  return byIso("US")!;
}

export interface PhoneField {
  element: HTMLElement;
  input: HTMLInputElement;
  // The number as E.164, or null when it isn't a full number yet.
  value(): string | null;
}

export function phoneField(initial: string, onChange: () => void): PhoneField {
  const start = initial ? split(initial) : null;
  let country = start?.country ?? guessCountry();

  const input = h("input", { type: "tel", inputmode: "tel", autocomplete: "tel-national", maxlength: 20, placeholder: "Phone number", value: start?.national ?? "" });
  const trigger: HTMLButtonElement = h("button", { type: "button", class: "phone-country", "aria-haspopup": "listbox" });
  const preview = h("div", { class: "muted small" });
  const popup = h("div", { class: "phone-pop hidden" });

  const number = (): string => {
    let digits = input.value.replace(/\D/g, "");
    if (digits.startsWith("0") && country.iso !== "IT") digits = digits.slice(1); // 0801… → 801…
    return digits;
  };
  const value = (): string | null => {
    const full = country.dial + number();
    return full.length >= 7 && full.length <= 15 ? `+${full}` : null;
  };
  const refresh = () => {
    trigger.textContent = `${country.iso} +${country.dial} ▾`;
    trigger.title = country.name;
    const v = value();
    preview.textContent = v ? `We'll use +${country.dial} ${number()}` : input.value.trim() ? "Add the full number, without the country code." : "";
  };
  const choose = (c: Country) => {
    country = c;
    popup.classList.add("hidden");
    refresh();
    onChange();
    input.focus();
  };

  // Paste or type "+234 801…": switch country and drop the code.
  input.addEventListener("input", () => {
    const text = input.value.trim();
    if (text.startsWith("+") || text.startsWith("00")) {
      const s = split(text.replace(/^00/, "+"));
      if (s) {
        country = s.country;
        input.value = s.national;
      }
    }
    refresh();
    onChange();
  });

  const search = h("input", { type: "text", placeholder: "Search country or code", "aria-label": "Search countries" });
  const list = h("div", { class: "phone-list", role: "listbox" });
  const paintList = () => {
    const q = search.value.trim().toLowerCase().replace(/^\+/, "");
    const shown = COUNTRIES.filter((c) => !q || c.name.toLowerCase().includes(q) || c.iso.toLowerCase() === q || c.dial.startsWith(q));
    clear(
      list,
      shown.length ? shown.map((c) => h("button", { type: "button", class: `phone-opt${c === country ? " on" : ""}`, role: "option", onclick: () => choose(c) }, h("span", {}, `${c.name}`), h("span", { class: "muted" }, `+${c.dial}`))) : h("div", { class: "muted small", style: "padding:8px" }, "No match")
    );
  };
  search.addEventListener("input", paintList);
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      (list.querySelector(".phone-opt") as HTMLButtonElement | null)?.click();
    } else if (e.key === "Escape") popup.classList.add("hidden");
  });
  trigger.addEventListener("click", () => {
    const opening = popup.classList.contains("hidden");
    popup.classList.toggle("hidden", !opening);
    if (opening) {
      search.value = "";
      paintList();
      search.focus();
      list.querySelector(".on")?.scrollIntoView({ block: "center" });
    }
  });
  document.addEventListener("click", (e) => {
    if (!element.contains(e.target as Node)) popup.classList.add("hidden");
  });

  clear(popup, search, list);
  const element = h("div", { class: "phone" }, h("div", { class: "phone-row" }, trigger, input), preview, popup);
  refresh();
  return { element, input, value };
}
