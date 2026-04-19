const router = require('express').Router();
const auth = require('../middleware/auth');
const Share = require('../models/Share');
const Record = require('../models/Record');
const Metrics = require('../models/Metrics');

function genCode() {
  return 'HV-' + Math.random().toString(36).substr(2, 6).toUpperCase();
}

// Create share code
router.post('/generate', auth, async (req, res) => {
  try {
    const { level, expiryHours, label } = req.body;
    const expiresAt = new Date(Date.now() + (expiryHours || 24) * 3600000);
    let code;
    do { code = genCode(); } while (await Share.findOne({ code }));
    const share = await Share.create({ user: req.user.id, code, level, label, expiresAt });
    res.json(share);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Get my shares
router.get('/mine', auth, async (req, res) => {
  try {
    const shares = await Share.find({ user: req.user.id, revoked: false }).sort({ createdAt: -1 });
    res.json(shares);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Revoke share
router.put('/:id/revoke', auth, async (req, res) => {
  try {
    await Share.findOneAndUpdate({ _id: req.params.id, user: req.user.id }, { revoked: true });
    res.json({ message: 'Revoked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Access by code (public)
router.post('/access', async (req, res) => {
  try {
    const { code } = req.body;
    const share = await Share.findOne({ code, revoked: false }).populate('user', 'name hvId blood');
    if (!share) return res.status(404).json({ error: 'Invalid code' });
    if (share.expiresAt < new Date()) return res.status(410).json({ error: 'Code expired' });

    share.accessCount += 1;
    await share.save();

    const data = { owner: share.user, level: share.level };
    if (['view_all', 'view_records'].includes(share.level)) {
      data.records = await Record.find({ user: share.user._id }).select('-content').sort({ createdAt: -1 });
    }
    if (['view_all', 'view_metrics'].includes(share.level)) {
      data.metrics = await Metrics.find({ user: share.user._id }).sort({ loggedAt: -1 }).limit(30);
    }
    if (share.level === 'view_summary') {
      data.records = await Record.find({ user: share.user._id }).select('title type date mlSummary').sort({ createdAt: -1 });
    }
    res.json(data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
