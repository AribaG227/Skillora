const router = require('express').Router();
router.post('/analyze', require('../controllers/resumeController').analyze);
module.exports = router;
