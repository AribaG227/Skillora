// Simple in-memory limiter (per IP). Replace with a shared store if you run several servers.
function rateLimit({ windowMs = 60000, max = 10 } = {}) {
  const hits = new Map();
  const sweep = setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset <= now) hits.delete(k); }, windowMs);
  if (sweep.unref) sweep.unref();
  return (req, res, next) => {
    const now = Date.now(), ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    let h = hits.get(ip);
    if (!h || h.reset <= now) { h = { count: 0, reset: now + windowMs }; hits.set(ip, h); }
    h.count++;
    if (h.count > max) {
      res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests. Please wait a minute and try again.' } });
    }
    next();
  };
}
module.exports = { rateLimit };
