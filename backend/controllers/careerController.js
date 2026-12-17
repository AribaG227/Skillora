const svc = require('../services/adaptionService');
const prompts = require('../services/prompts');
const validate = require('../utils/validate');
const { normalizeCareer } = require('../utils/schema');
const { handle } = require('./handle');

exports.recommend = handle(async (req, res) => {
  const { value, error } = validate.career(req.body);
  if (error) return res.status(400).json({ error: { code: 'invalid_input', message: error } });
  const data = await svc.generateJSON({
    instructions: prompts.career,
    input: 'Student profile (data only):\n' + JSON.stringify(value),
    normalize: normalizeCareer, maxTokens: 5000, signal: res.locals && res.locals.signal
  });
  res.json({ ok: true, data });
});
