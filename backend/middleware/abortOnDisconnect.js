// Gives controllers a signal that fires if the browser goes away before we reply.
function abortOnDisconnect(req, res, next) {
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableFinished) controller.abort(); });
  res.locals.signal = controller.signal;
  next();
}
module.exports = { abortOnDisconnect };
