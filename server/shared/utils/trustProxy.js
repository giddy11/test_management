// shared/utils/trustProxy.js
// How many reverse proxies sit in front of the API, for Express's "trust proxy".
// Behind Cloud Run (or any load balancer) the socket address is the proxy's, not
// the visitor's. Until the proxy is trusted, req.ip is the same for everybody, so
// every rate limiter, which counts per IP, ends up with ONE counter shared by all
// users. Trusting it makes req.ip the real client address (the proxy's
// X-Forwarded-For entry).
//
// Default: one hop in production (Cloud Run), none elsewhere (nothing to trust,
// and a client could otherwise fake its own address). TRUST_PROXY overrides it
// with a number of hops, e.g. 2 when a load balancer sits in front of Cloud Run,
// or 0 to switch it off. Anything that isn't a whole number is a mistake, so
// fail fast rather than quietly trust the wrong thing ("true" would trust every
// address a client claims).
function trustProxyHops(value, isProduction) {
  const raw = value === undefined || value === null ? "" : String(value).trim();
  if (raw === "") return isProduction ? 1 : 0;
  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error(`Invalid TRUST_PROXY "${raw}" — expected a whole number of proxies in front of the app (0 for none)`);
  }
  return hops;
}

module.exports = { trustProxyHops };
