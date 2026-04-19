const mongoose = require('mongoose');

const recordSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['prescription','lab','xray','consultation','vaccination','surgery'], required: true },
  title: { type: String, required: true },
  date: { type: String, required: true },
  doctor: String,
  facility: String,
  notes: String,
  tags: [String],
  content: String,
  fileUrl: String,
  fileName: String,
  fileSize: Number,
  mlSummary: {
    summary: String,
    medications: [String],
    diagnoses: [String],
    testResults: [{ name: String, value: String, unit: String, ref: String }],
    instructions: [String],
    keySentences: [String],
    confidence: Number,
    generatedAt: Date
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

recordSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('Record', recordSchema);
