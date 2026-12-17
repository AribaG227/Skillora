const svc = require('../services/adaptionService');
const prompts = require('../services/prompts');
const validate = require('../utils/validate');
const { normalizeRoadmap } = require('../utils/schema');
const { handle } = require('./handle');

exports.generate = handle(async (req, res) => {
  const { value, error } = validate.roadmap(req.body);
  if (error) return res.status(400).json({ error: { code: 'invalid_input', message: error } });
  const data = await svc.generateJSON({
    instructions: prompts.roadmap,
    input: 'Student data only:\n' + JSON.stringify(value),
    normalize: normalizeRoadmap, maxTokens: 4000, signal: res.locals && res.locals.signal
  });
  res.json({ ok: true, data });
});
