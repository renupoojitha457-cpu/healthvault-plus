const router = require('express').Router();
const axios = require('axios');
const auth = require('../middleware/auth');
const Metrics = require('../models/Metrics');

const ML_URL = () => process.env.ML_SERVICE_URL || 'http://localhost:8000';

// Full analysis
router.post('/analyze', auth, async (req, res) => {
  try {
    const metrics = await Metrics.find({ user: req.user.id }).sort({ loggedAt: 1 });
    if (!metrics.length) return res.status(400).json({ error: 'No metrics data' });
    const mlRes = await axios.post(`${ML_URL()}/analyze`, { metrics }, { timeout: 30000 });
    res.json(mlRes.data);
  } catch (err) {
    if (err.code === 'ECONNREFUSED') return res.status(503).json({ error: 'ML service offline. Run: cd ml && python app.py' });
    res.status(500).json({ error: err.message });
  }
});

// Future prediction
router.post('/predict', auth, async (req, res) => {
  try {
    const metrics = await Metrics.find({ user: req.user.id }).sort({ loggedAt: 1 });
    if (metrics.length < 3) return res.status(400).json({ error: 'Need at least 3 metric entries' });
    const mlRes = await axios.post(`${ML_URL()}/predict`, { metrics }, { timeout: 30000 });
    res.json(mlRes.data);
  } catch (err) {
    if (err.code === 'ECONNREFUSED') return res.status(503).json({ error: 'ML service offline. Run: cd ml && python app.py' });
    res.status(500).json({ error: err.message });
  }
});

// Health status check for ML service
router.get('/status', auth, async (req, res) => {
  try {
    const r = await axios.get(`${ML_URL()}/health`, { timeout: 5000 });
    res.json({ online: true, ...r.data });
  } catch {
    res.json({ online: false });
  }
});

module.exports = router;
