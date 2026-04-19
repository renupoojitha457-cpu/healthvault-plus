const mongoose = require('mongoose');

const metricsSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  bp_sys: Number,
  bp_dia: Number,
  heart_rate: Number,
  glucose: Number,
  weight: Number,
  spo2: Number,
  temp: Number,
  cholesterol: Number,
  notes: String,
  healthScore: Number,
  loggedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Metrics', metricsSchema);
