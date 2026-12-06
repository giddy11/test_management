// shared/utils/tests/trustProxy.spec.js
// How many proxies in front of the API are trusted when reading the client's IP.
// Too few and every user shares one rate-limit counter (behind Cloud Run); too
// many and a client can fake its address, so the value is strict.
const { trustProxyHops } = require("../trustProxy");

describe("trustProxyHops", () => {
  it("trusts one proxy in production (Cloud Run) and none elsewhere, by default", () => {
    expect(trustProxyHops(undefined, true)).toBe(1);
    expect(trustProxyHops("", true)).toBe(1);
    expect(trustProxyHops("   ", true)).toBe(1);
    expect(trustProxyHops(undefined, false)).toBe(0);
    expect(trustProxyHops("", false)).toBe(0);
  });

  it("takes a number of hops from TRUST_PROXY, in any environment", () => {
    expect(trustProxyHops("2", true)).toBe(2);
    expect(trustProxyHops(" 1 ", false)).toBe(1);
    expect(trustProxyHops("0", true)).toBe(0); // switched off on purpose
  });

  it("refuses anything that isn't a whole number of proxies", () => {
    for (const bad of ["true", "false", "yes", "-1", "1.5", "loopback", "NaN"]) {
      expect(() => trustProxyHops(bad, true)).toThrow(/Invalid TRUST_PROXY/);
    }
  });
});
