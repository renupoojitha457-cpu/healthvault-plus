const router = require('express').Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const auth = require('../middleware/auth');
const Record = require('../models/Record');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', process.env.UPLOAD_DIR || 'uploads', req.user.id);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// Get all records
router.get('/', auth, async (req, res) => {
  try {
    const { type, search, page = 1, limit = 50 } = req.query;
    const query = { user: req.user.id };
    if (type && type !== 'all') query.type = type;
    if (search) query.$or = [
      { title: { $regex: search, $options: 'i' } },
      { doctor: { $regex: search, $options: 'i' } },
      { tags: { $in: [new RegExp(search, 'i')] } }
    ];
    const records = await Record.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    const total = await Record.countDocuments(query);
    res.json({ records, total, page: Number(page) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single record
router.get('/:id', auth, async (req, res) => {
  try {
    const record = await Record.findOne({ _id: req.params.id, user: req.user.id });
    if (!record) return res.status(404).json({ error: 'Record not found' });
    res.json(record);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create record
router.post('/', auth, upload.single('file'), async (req, res) => {
  try {
    const { type, title, date, doctor, facility, notes, tags, content } = req.body;
    if (!type || !title || !date) return res.status(400).json({ error: 'type, title, and date are required' });
    const record = await Record.create({
      user: req.user.id,
      type, title, date,
      doctor: doctor || '',
      facility: facility || '',
      notes: notes || '',
      tags: tags ? JSON.parse(tags) : [],
      content: content || '',
      fileUrl: req.file ? `/uploads/${req.user.id}/${req.file.filename}` : null,
      fileName: req.file ? req.file.originalname : null,
      fileSize: req.file ? req.file.size : null
    });
    res.status(201).json(record);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update record
router.put('/:id', auth, async (req, res) => {
  try {
    const record = await Record.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { ...req.body, updatedAt: new Date() },
      { new: true }
    );
    if (!record) return res.status(404).json({ error: 'Record not found' });
    res.json(record);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete record
router.delete('/:id', auth, async (req, res) => {
  try {
    const record = await Record.findOneAndDelete({ _id: req.params.id, user: req.user.id });
    if (!record) return res.status(404).json({ error: 'Record not found' });
    if (record.fileUrl) {
      const fp = path.join(__dirname, '..', record.fileUrl);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Summarize record via ML service
router.post('/:id/summarize', auth, async (req, res) => {
  try {
    const record = await Record.findOne({ _id: req.params.id, user: req.user.id });
    if (!record) return res.status(404).json({ error: 'Record not found' });

    const text = record.content || record.notes || record.title;
    if (!text || text.length < 20) return res.status(400).json({ error: 'Not enough text content to summarize' });

    // Call Python ML service
    const mlRes = await axios.post(`${process.env.ML_SERVICE_URL}/summarize`, {
      text,
      type: record.type,
      record_id: record._id
    }, { timeout: 30000 });

    record.mlSummary = { ...mlRes.data, generatedAt: new Date() };
    await record.save();
    res.json(record.mlSummary);
  } catch (err) {
    if (err.code === 'ECONNREFUSED') return res.status(503).json({ error: 'ML service is not running. Start the Python ML server.' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
