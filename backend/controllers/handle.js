// Wraps async controllers so every error reaches the central error handler.
exports.handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
