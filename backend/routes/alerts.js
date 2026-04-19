// alerts.js
const router = require('express').Router();
const auth = require('../middleware/auth');
const Alert = require('../models/Alert');

router.get('/', auth, async (req, res) => {
  try {
    const alerts = await Alert.find({ user: req.user.id }).sort({ createdAt: -1 });
    res.json(alerts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id/dismiss', auth, async (req, res) => {
  try {
    await Alert.findOneAndUpdate({ _id: req.params.id, user: req.user.id }, { dismissed: true });
    res.json({ message: 'Dismissed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/dismissed', auth, async (req, res) => {
  try {
    await Alert.deleteMany({ user: req.user.id, dismissed: true });
    res.json({ message: 'Cleared' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
