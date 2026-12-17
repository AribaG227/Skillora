// All communication with Adaption lives here. The API key is read from process.env only.
// Docs: POST {base}/api/v1/responses  with  Authorization: Bearer <key>  (Responses API).
const { extractJSON } = require('../utils/json');

class AdaptionError extends Error {
  constructor(message, status = 502, code = 'upstream_error') { super(message); this.name = 'AdaptionError'; this.status = status; this.code = code; }
}

const cfg = () => ({
  base: (process.env.ADAPTION_BASE_URL || 'https://api.prod.adaptionlabs.ai').replace(/\/+$/, ''),
  model: process.env.ADAPTION_MODEL || 'qwen3.5-397b',
  timeout: Number(process.env.ADAPTION_TIMEOUT_MS) || 60000, // one attempt
  // Both attempts together. Capped below the browser's 90s limit.
  total: Math.min(Number(process.env.ADAPTION_TOTAL_TIMEOUT_MS) || 80000, 85000)
});

function textOf(data) {
  if (data && typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;
  const parts = [];
  for (const item of (data && data.output) || []) {
    if (item && item.type === 'message') for (const c of item.content || []) if (c && c.type === 'output_text' && c.text) parts.push(c.text);
  }
  return parts.join('\n');
}

const cancelled = () => new AdaptionError('The request was cancelled.', 499, 'client_closed');
const MIN_RETRY_MS = 15000; // a retry with less time than this is unlikely to finish

// Sends one request and returns the model's text.
async function generateText({ instructions, input, maxTokens = 4000, temperature = 0.4, timeoutMs, signal }, fetchImpl = globalThis.fetch) {
  const key = process.env.ADAPTION_API_KEY;
  if (!key) throw new AdaptionError('The AI service is not configured on the server.', 503, 'not_configured');
  const { base, model, timeout } = cfg();
  if (signal && signal.aborted) throw cancelled();
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  if (signal) signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, timeoutMs || timeout);
  const aborted = () => (signal && signal.aborted ? cancelled() : new AdaptionError('The AI service took too long to respond. Please try again.', 504, 'timeout'));
  try {
    let res;
    try {
      res = await fetchImpl(`${base}/api/v1/responses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, instructions, input, max_output_tokens: maxTokens, temperature, store: false }),
        signal: ctl.signal
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw aborted();
      throw new AdaptionError('Could not reach the AI service. Please try again shortly.', 502, 'network');
    }
    if (!res.ok) {
      if (res.status === 429) throw new AdaptionError('The AI service is busy. Please wait a moment and try again.', 429, 'upstream_busy');
      if (res.status === 401 || res.status === 403) throw new AdaptionError('The server could not authenticate with the AI service.', 502, 'upstream_auth');
      if (res.status === 400 || res.status === 404) throw new AdaptionError('The AI service rejected the request. Check the configured model name.', 502, 'upstream_rejected');
      throw new AdaptionError('The AI service had a problem. Please try again.', 502, 'upstream_error');
    }
    let data;
    try { data = await res.json(); } catch (e) {
      if (e && e.name === 'AbortError') throw aborted();
      throw new AdaptionError('The AI service returned an unreadable response.', 502, 'bad_response');
    }

    console.log('[ai] response details:', JSON.stringify({
  status: data?.status,
  error: data?.error ? {
    code: data.error.code // no message: it could echo submitted text
  } : null,
  incompleteReason: data?.incomplete_details?.reason,
  outputTypes: (data?.output || []).map(item => ({
    type: item?.type,
    status: item?.status,
    contentTypes: (item?.content || []).map(c => c?.type)
  })),
  usage: {
    outputTokens: data?.usage?.output_tokens,
    reasoningTokens: data?.usage?.output_tokens_details?.reasoning_tokens
  }
}));
    if (data && (data.status === 'failed' || data.error)) throw new AdaptionError('The AI service could not complete the request.', 502, 'upstream_failed');
    const text = textOf(data);
    if (!text) throw new AdaptionError('The AI service returned an empty answer. Please try again.', 502, 'empty');
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', stop);
  }
}

// Asks for JSON, parses it and validates it with `normalize`. Retries once on bad output.
async function generateJSON({ instructions, input, normalize, maxTokens, signal }, fetchImpl) {
  const { timeout, total } = cfg();
  const deadline = Date.now() + total;
  let lastText = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const extra = attempt ? '\n\nYour previous reply was not valid JSON for the required shape. Reply again with ONLY the JSON object.' : '';
    const remaining = deadline - Date.now();
    if (attempt && remaining < MIN_RETRY_MS) break;
    lastText = await generateText({ instructions: instructions + extra, input, maxTokens, temperature: attempt ? 0.2 : 0.4, timeoutMs: Math.min(timeout, remaining), signal }, fetchImpl);
    const parsed = extractJSON(lastText);
    const value = parsed && normalize(parsed);
    if (value) return value;
  }
  throw new AdaptionError('The AI returned an unexpected format. Please try again.', 502, 'bad_format');
}

module.exports = { generateText, generateJSON, AdaptionError, cfg };
