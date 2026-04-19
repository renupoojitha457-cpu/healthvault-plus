const mongoose = require('mongoose');

const shareSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  code: { type: String, unique: true },
  level: { type: String, enum: ['view_all','view_records','view_metrics','view_summary'], default: 'view_all' },
  label: String,
  expiresAt: Date,
  revoked: { type: Boolean, default: false },
  accessCount: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Share', shareSchema);
