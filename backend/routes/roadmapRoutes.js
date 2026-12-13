const router = require('express').Router();
router.post('/generate', require('../controllers/roadmapController').generate);
module.exports = router;
