const router = require('express').Router();
const axios = require('axios');
const auth = require('../middleware/auth');
const Metrics = require('../models/Metrics');
const Alert = require('../models/Alert');

// Get all metrics
router.get('/', auth, async (req, res) => {
  try {
    const metrics = await Metrics.find({ user: req.user.id }).sort({ loggedAt: 1 });
    res.json(metrics);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Log new metrics entry
router.post('/', auth, async (req, res) => {
  try {
    const { bp_sys, bp_dia, heart_rate, glucose, weight, spo2, temp, cholesterol, notes } = req.body;
    const entry = await Metrics.create({
      user: req.user.id,
      bp_sys: bp_sys ? Number(bp_sys) : undefined,
      bp_dia: bp_dia ? Number(bp_dia) : undefined,
      heart_rate: heart_rate ? Number(heart_rate) : undefined,
      glucose: glucose ? Number(glucose) : undefined,
      weight: weight ? Number(weight) : undefined,
      spo2: spo2 ? Number(spo2) : undefined,
      temp: temp ? Number(temp) : undefined,
      cholesterol: cholesterol ? Number(cholesterol) : undefined,
      notes
    });

    // Auto-generate alerts via ML service
    try {
      const allMetrics = await Metrics.find({ user: req.user.id }).sort({ loggedAt: 1 });
      const mlRes = await axios.post(`${process.env.ML_SERVICE_URL}/alerts`, {
        metrics: allMetrics
      }, { timeout: 15000 });

      // Remove old non-dismissed alerts and save new ones
      await Alert.deleteMany({ user: req.user.id, dismissed: false });
      if (mlRes.data.alerts?.length) {
        const alertDocs = mlRes.data.alerts.map(a => ({ ...a, user: req.user.id }));
        await Alert.insertMany(alertDocs);
      }
    } catch (mlErr) {
      // ML service down — non-fatal, just skip alerts
      console.warn('ML service unavailable for alerts:', mlErr.message);
    }

    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a metrics entry
router.delete('/:id', auth, async (req, res) => {
  try {
    await Metrics.findOneAndDelete({ _id: req.params.id, user: req.user.id });
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
