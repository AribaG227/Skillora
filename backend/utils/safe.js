// Removes anything that looks like the Adaption key before text is logged or returned.
function redact(text) {
  let s = String(text == null ? '' : text);
  const key = process.env.ADAPTION_API_KEY;
  if (key) s = s.split(key).join('[redacted]');
  return s.replace(/pt_(live|test)_[A-Za-z0-9]+/g, '[redacted]');
}
module.exports = { redact };
