// Daily and concurrency caps that protect AI credits. In memory: resets on restart, per server instance.
function usageLimit({ perIpDaily = 100, totalDaily = 500, maxConcurrent = 5, now = Date.now } = {}) {
  let day = '', total = 0, running = 0;
  const perIp = new Map();
  // These statuses mean no AI work was billed, so the request is not counted.
  const REFUND = new Set([400, 404, 413, 429, 503]);
  const deny = (res, status, code, seconds, message) => {
    res.set('Retry-After', String(seconds));
    return res.status(status).json({ error: { code, message } });
  };
  return (req, res, next) => {
    const time = now(), today = new Date(time).toISOString().slice(0, 10);
    if (today !== day) { day = today; total = 0; perIp.clear(); }
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    const untilReset = Math.ceil((86400000 - (time % 86400000)) / 1000);
    if ((perIp.get(ip) || 0) >= perIpDaily) return deny(res, 429, 'daily_limit', untilReset, 'You have reached today’s AI limit. Please try again tomorrow.');
    if (total >= totalDaily) return deny(res, 429, 'daily_limit', untilReset, 'Skillora’s AI features have reached today’s limit. Please try again tomorrow.');
    if (running >= maxConcurrent) return deny(res, 503, 'busy', 30, 'The AI service is busy. Please try again in a moment.');
    running++; total++; perIp.set(ip, (perIp.get(ip) || 0) + 1);
    const countedOn = day;
    res.once('close', () => {
      running--;
      if (countedOn === day && res.writableFinished && REFUND.has(res.statusCode)) { total--; perIp.set(ip, perIp.get(ip) - 1); }
    });
    next();
  };
}
module.exports = { usageLimit };
