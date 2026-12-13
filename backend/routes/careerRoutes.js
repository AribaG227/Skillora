const router = require('express').Router();
router.post('/recommend', require('../controllers/careerController').recommend);
module.exports = router;
