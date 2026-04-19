// ================================================
// HealthVault+ Frontend Application
// ================================================

Chart.defaults.color = '#8fa8c8';
Chart.defaults.borderColor = '#1e3354';
Chart.defaults.font.family = 'Outfit';

let trendChartInst = null, histChartInst = null, anomalyChartInst = null;
let predBPInst = null, predGlucoseInst = null;
let currentRecordId = null;
let currentRecordFilterType = 'all';
let currentAlertFilter = 'all';
let cachedMetrics = [];
let currentUser = null;

// ── ICONS ──────────────────────────────────────
const ICONS = { prescription:'💊', lab:'🧪', xray:'🩻', consultation:'🩺', vaccination:'💉', surgery:'🏥' };

// ── AUTH ────────────────────────────────────────
function switchAuth(tab) {
  document.getElementById('loginForm').style.display = tab === 'login' ? 'block' : 'none';
  document.getElementById('registerForm').style.display = tab === 'register' ? 'block' : 'none';
  document.querySelectorAll('.auth-tab').forEach((t, i) => t.classList.toggle('active', (i === 0) === (tab === 'login')));
  document.getElementById('authError').style.display = 'none';
}

async function doLogin() {
  const email = document.getElementById('loginEmail').value.trim();
  const pass  = document.getElementById('loginPass').value;
  if (!email || !pass) return showAuthError('Please fill in all fields.');
  try {
    const res = await Api.login(email, pass);
    Api.token = res.token;
    localStorage.setItem('hv_token', res.token);
    currentUser = res.user;
    enterApp();
  } catch (e) { showAuthError(e.message); }
}



async function doRegister() {
  const name  = document.getElementById('regName').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const pass  = document.getElementById('regPass').value;
  if (!name || !email || !pass) return showAuthError('Please fill in all fields.');
  try {
    const res = await Api.register(name, email, pass);
    Api.token = res.token;
    localStorage.setItem('hv_token', res.token);
    currentUser = res.user;
    enterApp();
  } catch (e) { showAuthError(e.message); }
}

function showAuthError(msg) {
  const el = document.getElementById('authError');
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}

function logout() {
  localStorage.removeItem('hv_token');
  Api.token = null;
  currentUser = null;
  document.getElementById('mainApp').style.display = 'none';
  document.getElementById('authScreen').style.display = 'flex';
}

async function enterApp() {
  document.getElementById('authScreen').style.display = 'none';
  document.getElementById('mainApp').style.display = 'block';
  try { currentUser = await Api.getMe(); } catch {}
  updateSidebar();
  checkMLStatus();
  loadDashboard();
  document.getElementById('recDate').value = new Date().toISOString().split('T')[0];
}

// ── SIDEBAR ─────────────────────────────────────
function updateSidebar() {
  if (!currentUser) return;
  const initials = (currentUser.name || 'HV').split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
  document.getElementById('sidebarAvatar').textContent = initials;
  document.getElementById('sidebarName').textContent = currentUser.name || '—';
  const age = currentUser.dob ? Math.floor((Date.now() - new Date(currentUser.dob)) / 31557600000) : null;
  document.getElementById('sidebarMeta').textContent = [age ? `Age ${age}` : null, currentUser.blood].filter(Boolean).join(' · ');
  document.getElementById('hvBadge').textContent = currentUser.hvId || 'HV-00000';
}

async function checkMLStatus() {
  const dot = document.getElementById('mlDot');
  const txt = document.getElementById('mlStatusText');
  try {
    const s = await Api.mlStatus();
    if (s.online) {
      dot.style.background = '#68d391'; txt.textContent = 'ML Server Online';
    } else {
      dot.style.background = '#fc8181'; txt.textContent = 'ML Server Offline';
    }
  } catch {
    dot.style.background = '#fc8181'; txt.textContent = 'ML Server Offline';
  }
}

// ── PAGE ROUTING ────────────────────────────────
function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const page = document.getElementById('page-' + name);
  if (page) page.classList.add('active');
  const nav = document.querySelector(`[data-page="${name}"]`);
  if (nav) nav.classList.add('active');
  if (name === 'dashboard') loadDashboard();
  if (name === 'records')   loadRecords();
  if (name === 'metrics')   loadMetricsPage();
  if (name === 'alerts')    loadAlerts();
  if (name === 'share')     loadShares();
  if (name === 'profile')   loadProfile();
}

// ── DASHBOARD ───────────────────────────────────
async function loadDashboard() {
  const hour = new Date().getHours();
  const emoji = hour < 12 ? '🌅' : hour < 17 ? '☀️' : '🌙';
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (currentUser?.name || '').split(' ')[0] || 'there';
  document.getElementById('dashTitle').textContent = `Dashboard ${emoji}`;
  document.getElementById('dashSub').textContent = `${greet}, ${firstName}. Your health intelligence is ready.`;

  try {
    const [recData, metricsData, alertsData] = await Promise.all([
      Api.getRecords({ limit: 5 }),
      Api.getMetrics(),
      Api.getAlerts()
    ]);
    cachedMetrics = metricsData;
    const activeAlerts = alertsData.filter(a => !a.dismissed);

    document.getElementById('ds-records').textContent = recData.total || 0;
    document.getElementById('ds-metrics').textContent = metricsData.length;
    document.getElementById('ds-alerts').textContent = activeAlerts.length;
    document.getElementById('alertBadge').textContent = activeAlerts.length;
    document.getElementById('recBadge').textContent = recData.total || 0;

    // Health score from latest metrics
    if (metricsData.length) {
      const latest = metricsData[metricsData.length - 1];
      const score = computeClientScore(latest);
      document.getElementById('ds-score').textContent = score || '—';
    }

    renderVitalsList(metricsData);
    renderRecentRecords(recData.records || []);
    renderDashAlerts(activeAlerts);
    renderTrendChart();
  } catch (e) {
    showToast('Error loading dashboard: ' + e.message, 'error');
  }
}

// Client-side score for instant display (mirrors Python logic)
function computeClientScore(entry) {
  const WEIGHTS = { bp_sys: 0.20, bp_dia: 0.15, heart_rate: 0.12, glucose: 0.20, spo2: 0.18, temp: 0.08, cholesterol: 0.07 };
  const RANGES = {
    bp_sys: { low:90, high:120, wh:130, ch:140 }, bp_dia: { low:60, high:80, wh:85, ch:90 },
    heart_rate: { low:60, high:100, wh:100, ch:120 }, glucose: { low:70, high:100, wh:125, ch:200 },
    spo2: { low:95, high:100, inv:true }, temp: { low:36.1, high:37.2, wh:37.5, ch:38 },
    cholesterol: { low:0, high:200, wh:239, ch:240 }
  };
  let sum = 0, tw = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) {
    const v = parseFloat(entry[k]);
    if (isNaN(v)) continue;
    const r = RANGES[k]; if (!r) continue;
    let s;
    if (r.inv) {
      s = v >= r.high ? 100 : v >= r.low ? 70 + (v-r.low)/(r.high-r.low)*30 : v >= 90 ? 30+(v-90)/(r.low-90)*40 : 10;
    } else {
      if (v >= r.low && v <= r.high) s = 85 + (v-r.low)/Math.max(r.high-r.low,1)*15;
      else if (v < r.low) s = Math.max(20, 85*(v/r.low));
      else if (v <= (r.wh||r.high*1.1)) s = 60 + ((r.wh||r.high*1.1)-v)/Math.max((r.wh||r.high*1.1)-r.high,1)*25;
      else if (v <= (r.ch||r.high*1.2)) s = 30 + ((r.ch||r.high*1.2)-v)/Math.max((r.ch||r.high*1.2)-(r.wh||r.high*1.1),1)*30;
      else s = Math.max(10, 30-(v-(r.ch||r.high*1.2))*2);
    }
    sum += Math.max(0,Math.min(100,s)) * w; tw += w;
  }
  return tw > 0 ? Math.round(sum / tw) : null;
}

function renderVitalsList(metrics) {
  const el = document.getElementById('vitalsList');
  if (!metrics.length) { el.innerHTML = '<div class="empty-state-sm">No metrics yet. <a onclick="openMetricsModal()" class="link">Log reading →</a></div>'; return; }
  const latest = metrics[metrics.length - 1];
  const fields = [
    { key:'bp_sys', label:'Blood Pressure', fmt: v => `${v}/${latest.bp_dia||'—'} mmHg`, st: v => v>=140?'bad':v>=130?'warn':'ok' },
    { key:'heart_rate', label:'Heart Rate', fmt: v => `${v} bpm`, st: v => v>100?'warn':v<55?'warn':'ok' },
    { key:'glucose', label:'Blood Glucose', fmt: v => `${v} mg/dL`, st: v => v>=126?'bad':v>=100?'warn':'ok' },
    { key:'spo2', label:'SpO2', fmt: v => `${v}%`, st: v => v<90?'bad':v<95?'warn':'ok' },
    { key:'temp', label:'Temperature', fmt: v => `${v}°C`, st: v => v>=38?'bad':v>=37.5?'warn':'ok' },
    { key:'weight', label:'Weight', fmt: v => `${v} kg`, st: () => 'ok' }
  ];
  const stLabel = { ok:'Normal', warn:'Watch', bad:'Alert' };
  el.innerHTML = fields.filter(f => latest[f.key] != null).map(f => {
    const v = parseFloat(latest[f.key]);
    const st = f.st(v);
    return `<div class="vital-row">
      <span class="vital-name">${f.label}</span>
      <span class="vital-val">${f.fmt(v)}</span>
      <span class="vital-status vs-${st}">${stLabel[st]}</span>
    </div>`;
  }).join('') || '<div class="empty-state-sm">No vital data in latest entry.</div>';
}

function renderRecentRecords(records) {
  const el = document.getElementById('recentRecords');
  if (!records.length) { el.innerHTML = '<div class="empty-state-sm">No records yet. <a onclick="showPage(\'upload\')" class="link">Upload →</a></div>'; return; }
  el.innerHTML = records.slice(0, 5).map(r =>
    `<div class="recent-record-item" onclick="openRecordDetail('${r._id}')">
      <span class="rr-icon">${ICONS[r.type]||'📄'}</span>
      <div><div class="rr-name">${r.title}</div><div class="rr-meta">${r.date||''}${r.doctor?' · '+r.doctor:''}</div></div>
    </div>`
  ).join('');
}

function renderDashAlerts(alerts) {
  const el = document.getElementById('dashAlerts');
  if (!alerts.length) { el.innerHTML = '<div class="empty-state-sm">No alerts — keep it up! 🎉</div>'; return; }
  const icons = { critical:'🔴', warning:'🟡', info:'🔵' };
  el.innerHTML = alerts.slice(0, 3).map(a =>
    `<div class="alert-item ${a.type}">
      <span class="alert-icon">${icons[a.type]||'⚠️'}</span>
      <div class="alert-content"><div class="alert-title">${a.title}</div><div class="alert-desc" style="font-size:12px">${a.message}</div></div>
    </div>`
  ).join('');
}

function renderTrendChart() {
  const key = document.getElementById('trendMetric').value;
  const ctx = document.getElementById('trendChart').getContext('2d');
  if (trendChartInst) trendChartInst.destroy();
  if (!cachedMetrics.length) return;
  const sorted = [...cachedMetrics].sort((a,b) => new Date(a.loggedAt)-new Date(b.loggedAt));
  const labels = sorted.map(m => new Date(m.loggedAt).toLocaleDateString('en-IN',{month:'short',day:'numeric'}));
  const data = key === 'score'
    ? sorted.map(m => computeClientScore(m))
    : sorted.map(m => m[key] != null ? parseFloat(m[key]) : null);
  trendChartInst = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [{ label: key==='score'?'Health Score':key, data, borderColor:'#00d4b4', backgroundColor:'rgba(0,212,180,0.07)', pointBackgroundColor:'#00d4b4', pointRadius:4, tension:0.4, fill:true, borderWidth:2 }] },
    options: { responsive:true, maintainAspectRatio:false, scales:{ y:{grid:{color:'rgba(30,51,84,0.8)'},ticks:{color:'#8fa8c8'}}, x:{grid:{color:'rgba(30,51,84,0.4)'},ticks:{color:'#8fa8c8'}} }, plugins:{ legend:{labels:{color:'#8fa8c8'}} } }
  });
}

// ── RECORDS ─────────────────────────────────────
async function loadRecords() {
  const search = document.getElementById('recordSearch').value;
  const params = {};
  if (currentRecordFilterType !== 'all') params.type = currentRecordFilterType;
  if (search) params.search = search;
  document.getElementById('recordsGrid').innerHTML = '<div class="loading-box"><span class="spinner"></span> Loading...</div>';
  try {
    const { records, total } = await Api.getRecords(params);
    document.getElementById('recBadge').textContent = total || 0;
    renderRecordsGrid(records);
  } catch (e) {
    document.getElementById('recordsGrid').innerHTML = `<div class="empty-big"><div class="empty-icon">⚠️</div><div class="empty-title">Error loading records</div><div class="empty-sub">${e.message}</div></div>`;
  }
}

function renderRecordsGrid(records) {
  const grid = document.getElementById('recordsGrid');
  if (!records.length) {
    grid.innerHTML = `<div class="empty-big"><div class="empty-icon">📁</div><div class="empty-title">No records found</div><div class="empty-sub">Upload your first medical record to get started</div><button class="btn btn-primary" onclick="showPage('upload')">Upload Record</button></div>`;
    return;
  }
  grid.innerHTML = records.map(r => {
    const sum = r.mlSummary;
    return `<div class="record-card" onclick="openRecordDetail('${r._id}')">
      ${sum ? '<div class="record-has-summary" title="ML Summary available"></div>' : ''}
      <div class="record-card-top"><span class="record-type-icon">${ICONS[r.type]||'📄'}</span><span class="record-date">${r.date||''}</span></div>
      <div class="record-title">${r.title}</div>
      ${r.doctor ? `<div class="record-doctor">👨‍⚕️ ${r.doctor}</div>` : ''}
      <div class="record-tags">${(r.tags||[]).map(t=>`<span class="record-tag">${t}</span>`).join('')}</div>
      ${sum?.summary ? `<div class="record-summary-strip">🧠 ${sum.summary.slice(0,100)}${sum.summary.length>100?'...':''}</div>` : ''}
    </div>`;
  }).join('');
}

function filterByType(type, btn) {
  currentRecordFilterType = type;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  loadRecords();
}

async function openRecordDetail(id) {
  currentRecordId = id;
  document.getElementById('recModalTitle').textContent = 'Loading...';
  document.getElementById('recModalBody').innerHTML = '<div class="loading-box"><span class="spinner"></span></div>';
  openModal('recordModal');
  try {
    const r = await Api.getRecord(id);
    document.getElementById('recModalTitle').textContent = `${ICONS[r.type]||'📄'} ${r.title}`;
    document.getElementById('recModalBody').innerHTML = buildRecordDetailHTML(r);
  } catch (e) {
    document.getElementById('recModalBody').innerHTML = `<div style="color:var(--red)">Error: ${e.message}</div>`;
  }
}

function buildRecordDetailHTML(r) {
  const sum = r.mlSummary;
  return `
    <div class="rec-detail-section"><div class="rec-detail-label">Type & Date</div><div class="rec-detail-val">${(r.type||'').charAt(0).toUpperCase()+(r.type||'').slice(1)} · ${r.date||'—'}</div></div>
    ${r.doctor ? `<div class="rec-detail-section"><div class="rec-detail-label">Doctor / Facility</div><div class="rec-detail-val">${r.doctor}</div></div>` : ''}
    ${r.notes ? `<div class="rec-detail-section"><div class="rec-detail-label">Notes</div><div class="rec-detail-val">${r.notes}</div></div>` : ''}
    ${r.tags?.length ? `<div class="rec-detail-section"><div class="rec-detail-label">Tags</div><div style="display:flex;flex-wrap:wrap;gap:6px">${r.tags.map(t=>`<span class="record-tag">${t}</span>`).join('')}</div></div>` : ''}
    ${r.content ? `<div class="rec-detail-section"><div class="rec-detail-label">Content</div><div class="rec-content-box">${r.content}</div></div>` : ''}
    ${r.fileUrl ? `<div class="rec-detail-section"><div class="rec-detail-label">Attached File</div><div class="rec-detail-val"><a href="${r.fileUrl}" target="_blank" style="color:var(--teal)">📎 ${r.fileName||'View File'}</a></div></div>` : ''}
    ${sum ? buildSummaryHTML(sum) : ''}
  `;
}

function buildSummaryHTML(sum) {
  if (!sum || sum.error) return '';
  let h = `<div class="ml-summary-box"><div class="ml-summary-title">🧠 ML Summary <span style="font-size:10px;color:var(--text3)">(${sum.confidence||0}% confidence · Python NLP)</span></div>`;
  h += `<div style="font-size:13px;color:var(--text2);margin-bottom:10px;line-height:1.6">${sum.summary}</div>`;
  if (sum.diagnoses?.length) h += `<div class="rs-section"><div class="rs-section-label">Diagnoses / Impressions</div><div class="rs-items">${sum.diagnoses.map(d=>`<span class="rs-item" style="color:var(--red)">${d.slice(0,80)}</span>`).join('')}</div></div>`;
  if (sum.medications?.length) h += `<div class="rs-section"><div class="rs-section-label">Medications</div><div class="rs-items">${sum.medications.map(m=>`<span class="rs-item" style="color:var(--teal)">${m}</span>`).join('')}</div></div>`;
  if (sum.testResults?.length) h += `<div class="rs-section"><div class="rs-section-label">Test Results</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:4px">${sum.testResults.map(t=>`<div style="background:var(--bg2);border-radius:6px;padding:6px 10px;font-size:12px"><span style="color:var(--text2)">${t.name}</span>: <strong>${t.value} ${t.unit}</strong>${t.ref?` <span style="color:var(--text3)">(${t.ref})</span>`:''}</div>`).join('')}</div></div>`;
  if (sum.instructions?.length) h += `<div class="rs-section"><div class="rs-section-label">Instructions</div>${sum.instructions.map(i=>`<div style="font-size:12px;color:var(--text2);padding:4px 0;border-bottom:1px solid var(--border)">→ ${i}</div>`).join('')}</div>`;
  if (sum.keySentences?.length) h += `<div class="rs-section"><div class="rs-section-label">Key Findings</div>${sum.keySentences.map(s=>`<div style="font-size:12.5px;background:var(--bg3);border-left:3px solid var(--blue);padding:6px 10px;margin-bottom:5px;border-radius:0 6px 6px 0">${s}</div>`).join('')}</div>`;
  h += '</div>';
  return h;
}

async function summarizeRecord() {
  if (!currentRecordId) return;
  const btn = document.getElementById('summarizeBtn');
  btn.innerHTML = '<span class="spinner"></span> Analyzing...';
  btn.disabled = true;
  try {
    const sum = await Api.summarizeRecord(currentRecordId);
    btn.innerHTML = '✅ Done';
    btn.disabled = false;
    // Refresh modal body
    const r = await Api.getRecord(currentRecordId);
    document.getElementById('recModalBody').innerHTML = buildRecordDetailHTML(r);
    showToast('ML summary generated!', 'success');
  } catch (e) {
    btn.innerHTML = '🧠 ML Summarize';
    btn.disabled = false;
    showToast('ML Error: ' + e.message, 'error');
  }
}

async function deleteCurrentRecord() {
  if (!currentRecordId || !confirm('Delete this record permanently?')) return;
  try {
    await Api.deleteRecord(currentRecordId);
    closeModal('recordModal');
    loadRecords();
    showToast('Record deleted.', 'success');
  } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

// File upload
let uploadedFile = null;
function handleFileSelect(e) { handleFile(e.target.files[0]); }
function handleDrop(e) { e.preventDefault(); document.getElementById('dropzone').classList.remove('drag-over'); handleFile(e.dataTransfer.files[0]); }
function handleFile(file) {
  if (!file) return;
  uploadedFile = file;
  const p = document.getElementById('filePreview');
  p.style.display = 'block';
  p.textContent = `📎 ${file.name} (${(file.size/1024).toFixed(0)} KB)`;
  if (file.type === 'text/plain') {
    const r = new FileReader();
    r.onload = e => { document.getElementById('recContent').value = e.target.result.slice(0, 8000); };
    r.readAsText(file);
  } else if (file.type.startsWith('image/')) {
    const r = new FileReader();
    r.onload = e => { p.innerHTML = `<img src="${e.target.result}" style="max-width:100%;max-height:120px;border-radius:6px;margin-top:8px">`; };
    r.readAsDataURL(file);
  }
  if (!document.getElementById('recDate').value) document.getElementById('recDate').value = new Date().toISOString().split('T')[0];
}

async function saveRecord() {
  const type = document.getElementById('recType').value;
  const title = document.getElementById('recTitle').value.trim();
  const date = document.getElementById('recDate').value;
  if (!type || !title || !date) { showToast('Fill in type, title, and date.', 'error'); return; }
  const btn = document.getElementById('saveRecBtn');
  btn.innerHTML = '<span class="spinner"></span> Saving...'; btn.disabled = true;
  try {
    const fd = new FormData();
    fd.append('type', type);
    fd.append('title', title);
    fd.append('date', date);
    fd.append('doctor', document.getElementById('recDoctor').value);
    fd.append('notes', document.getElementById('recNotes').value);
    fd.append('tags', JSON.stringify(document.getElementById('recTags').value.split(',').map(t=>t.trim()).filter(Boolean)));
    fd.append('content', document.getElementById('recContent').value);
    if (uploadedFile) fd.append('file', uploadedFile);
    await Api.createRecord(fd);
    ['recType','recTitle','recDate','recDoctor','recNotes','recTags','recContent'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('filePreview').style.display = 'none';
    uploadedFile = null;
    btn.innerHTML = 'Save Record'; btn.disabled = false;
    showToast('Record saved! 📁', 'success');
    showPage('records');
  } catch (e) {
    btn.innerHTML = 'Save Record'; btn.disabled = false;
    showToast('Error: ' + e.message, 'error');
  }
}

// ── METRICS ─────────────────────────────────────
function openMetricsModal() {
  ['m_bp_sys','m_bp_dia','m_heart_rate','m_glucose','m_weight','m_spo2','m_temp','m_cholesterol','m_notes'].forEach(id => document.getElementById(id).value = '');
  openModal('metricsModal');
}

async function saveMetrics() {
  const fields = ['bp_sys','bp_dia','heart_rate','glucose','weight','spo2','temp','cholesterol'];
  const body = {};
  fields.forEach(k => { const v = document.getElementById('m_'+k).value; if (v) body[k] = v; });
  body.notes = document.getElementById('m_notes').value;
  if (!Object.keys(body).some(k => fields.includes(k))) { showToast('Enter at least one metric.', 'error'); return; }
  const btn = document.getElementById('saveMetricsBtn');
  btn.innerHTML = '<span class="spinner"></span> Saving...'; btn.disabled = true;
  try {
    await Api.logMetrics(body);
    closeModal('metricsModal');
    btn.innerHTML = 'Save & Generate Alerts'; btn.disabled = false;
    showToast('Metrics saved! ML alerts generated. 💓', 'success');
    cachedMetrics = await Api.getMetrics();
    if (document.getElementById('page-metrics').classList.contains('active')) loadMetricsPage();
    if (document.getElementById('page-dashboard').classList.contains('active')) loadDashboard();
    // Refresh alert badge
    const alerts = await Api.getAlerts();
    const active = alerts.filter(a => !a.dismissed);
    document.getElementById('alertBadge').textContent = active.length;
    document.getElementById('ds-alerts').textContent = active.length;
  } catch (e) {
    btn.innerHTML = 'Save & Generate Alerts'; btn.disabled = false;
    showToast('Error: ' + e.message, 'error');
  }
}

async function loadMetricsPage() {
  try {
    cachedMetrics = await Api.getMetrics();
    renderMetricsCards();
    renderMetricsTable();
    renderHistoryChart();
  } catch (e) { showToast('Error loading metrics: ' + e.message, 'error'); }
}

function renderMetricsCards() {
  if (!cachedMetrics.length) { document.getElementById('metricsCards').innerHTML = ''; return; }
  const latest = cachedMetrics[cachedMetrics.length - 1];
  const fields = [
    { key:'bp_sys', label:'Systolic BP', unit:'mmHg', color:'mm-red', st: v => v>=140?'bad':v>=130?'warn':'ok' },
    { key:'bp_dia', label:'Diastolic BP', unit:'mmHg', color:'mm-amber', st: v => v>=90?'bad':v>=85?'warn':'ok' },
    { key:'heart_rate', label:'Heart Rate', unit:'bpm', color:'mm-red', st: v => v>100?'warn':v<55?'warn':'ok' },
    { key:'glucose', label:'Blood Glucose', unit:'mg/dL', color:'mm-amber', st: v => v>=126?'bad':v>=100?'warn':'ok' },
    { key:'weight', label:'Weight', unit:'kg', color:'mm-blue', st: () => 'ok' },
    { key:'spo2', label:'SpO2', unit:'%', color:'mm-teal', st: v => v<90?'bad':v<95?'warn':'ok' },
    { key:'temp', label:'Temperature', unit:'°C', color:'mm-purple', st: v => v>=38?'bad':v>=37.5?'warn':'ok' },
    { key:'cholesterol', label:'Cholesterol', unit:'mg/dL', color:'mm-green', st: v => v>=240?'bad':v>=200?'warn':'ok' }
  ];
  const stLabel = { ok:'✓ Normal', warn:'⚠ Watch', bad:'✕ Alert' };
  document.getElementById('metricsCards').innerHTML = fields.filter(f => latest[f.key] != null).map(f => {
    const v = parseFloat(latest[f.key]);
    const st = f.st(v);
    return `<div class="metric-mini-card ${f.color}">
      <div class="mm-label">${f.label}</div>
      <div class="mm-val">${v}<span class="mm-unit">${f.unit}</span></div>
      <div class="mm-status mm-${st}">${stLabel[st]}</div>
    </div>`;
  }).join('');
}

function renderMetricsTable() {
  const sorted = [...cachedMetrics].reverse();
  if (!sorted.length) { document.getElementById('metricsTable').innerHTML = '<div class="empty-state-sm">No entries yet.</div>'; return; }
  document.getElementById('metricsTable').innerHTML = `
    <div style="overflow-x:auto">
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="border-bottom:1px solid var(--border);color:var(--text3)">
        <th style="text-align:left;padding:8px 6px">Date</th>
        <th style="text-align:right;padding:8px 4px">BP Sys</th><th style="text-align:right;padding:8px 4px">BP Dia</th>
        <th style="text-align:right;padding:8px 4px">HR</th><th style="text-align:right;padding:8px 4px">Glucose</th>
        <th style="text-align:right;padding:8px 4px">SpO2</th><th style="text-align:right;padding:8px 4px">Temp</th>
        <th style="text-align:right;padding:8px 4px">Weight</th><th style="text-align:right;padding:8px 4px">Score</th>
        <th style="text-align:right;padding:8px 4px">Del</th>
      </tr></thead>
      <tbody>${sorted.map(m => {
        const sc = computeClientScore(m);
        const c = sc >= 80 ? 'var(--green)' : sc >= 60 ? 'var(--amber)' : 'var(--red)';
        const d = new Date(m.loggedAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
        return `<tr style="border-bottom:1px solid var(--border)">
          <td style="padding:8px 6px;color:var(--text2);white-space:nowrap">${d}</td>
          <td style="text-align:right;padding:8px 4px">${m.bp_sys??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.bp_dia??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.heart_rate??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.glucose??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.spo2??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.temp??'—'}</td>
          <td style="text-align:right;padding:8px 4px">${m.weight??'—'}</td>
          <td style="text-align:right;padding:8px 4px;font-weight:700;color:${c}">${sc??'—'}</td>
          <td style="text-align:right;padding:8px 4px"><button onclick="deleteMetric('${m._id}')" style="background:none;border:none;color:var(--red);cursor:pointer;font-size:13px">🗑</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;
}

async function deleteMetric(id) {
  if (!confirm('Delete this entry?')) return;
  try { await Api.deleteMetric(id); cachedMetrics = await Api.getMetrics(); renderMetricsCards(); renderMetricsTable(); renderHistoryChart(); showToast('Deleted.', 'success'); }
  catch (e) { showToast('Error: ' + e.message, 'error'); }
}

function renderHistoryChart() {
  const key = document.getElementById('historyMetric').value;
  const ctx = document.getElementById('historyChart').getContext('2d');
  if (histChartInst) histChartInst.destroy();
  if (!cachedMetrics.length) return;
  const sorted = [...cachedMetrics].sort((a,b)=>new Date(a.loggedAt)-new Date(b.loggedAt));
  const labels = sorted.map(m => new Date(m.loggedAt).toLocaleDateString('en-IN',{month:'short',day:'numeric'}));
  const data = sorted.map(m => m[key] != null ? parseFloat(m[key]) : null);
  const REFS = { bp_sys:{h:120,ch:140}, bp_dia:{h:80,ch:90}, heart_rate:{h:100,ch:120}, glucose:{h:100,ch:126}, spo2:{h:100,l:95}, temp:{h:37.2,ch:38} };
  const ref = REFS[key];
  const datasets = [{ label: key, data, borderColor:'#00d4b4', backgroundColor:'rgba(0,212,180,0.07)', pointBackgroundColor:'#00d4b4', pointRadius:5, tension:0.4, fill:true, borderWidth:2 }];
  if (ref?.h) datasets.push({ label:'Normal Upper', data:labels.map(()=>ref.h), borderColor:'rgba(246,173,85,0.5)', borderDash:[6,3], pointRadius:0, fill:false, borderWidth:1.5 });
  if (ref?.ch) datasets.push({ label:'Critical', data:labels.map(()=>ref.ch), borderColor:'rgba(252,129,129,0.5)', borderDash:[4,4], pointRadius:0, fill:false, borderWidth:1.5 });
  histChartInst = new Chart(ctx, {
    type:'line', data:{labels, datasets},
    options:{ responsive:true, maintainAspectRatio:false, scales:{ y:{grid:{color:'rgba(30,51,84,0.8)'},ticks:{color:'#8fa8c8'}}, x:{grid:{color:'rgba(30,51,84,0.4)'},ticks:{color:'#8fa8c8'}} }, plugins:{legend:{labels:{color:'#8fa8c8',boxWidth:12}}} }
  });
}

// ── ML ANALYSIS ─────────────────────────────────
async function runAnalysis() {
  document.getElementById('analysisBanner').style.display = 'none';
  document.getElementById('analysisResults').style.display = 'none';
  showToast('Running ML analysis on your Python server...', 'success');
  try {
    const res = await Api.runAnalysis();
    document.getElementById('analysisResults').style.display = 'block';

    // Score gauge
    const score = res.score?.overall;
    drawGauge('scoreGauge', score || 0);
    document.getElementById('scoreNumber').textContent = score ?? '—';
    const lbl = score >= 80 ? 'Excellent' : score >= 65 ? 'Good' : score >= 50 ? 'Fair' : 'Poor';
    const lc = score >= 80 ? 'var(--green)' : score >= 65 ? 'var(--teal)' : score >= 50 ? 'var(--amber)' : 'var(--red)';
    document.getElementById('scoreLabel').textContent = `${lbl} (scikit-learn)`;
    document.getElementById('scoreLabel').style.cssText = `color:${lc};background:${lc.replace(')',',0.12)').replace('var','rgba')};padding:3px 10px;border-radius:20px;font-size:11px;font-weight:600`;

    // Breakdown
    document.getElementById('scoreBreakdown').innerHTML = Object.entries(res.score?.breakdown || {}).map(([k,v]) => {
      const c = v >= 80 ? 'var(--green)' : v >= 60 ? 'var(--teal)' : v >= 40 ? 'var(--amber)' : 'var(--red)';
      const names = { bp_sys:'Systolic BP', bp_dia:'Diastolic BP', heart_rate:'Heart Rate', glucose:'Glucose', spo2:'SpO2', temp:'Temperature', cholesterol:'Cholesterol' };
      return `<div class="score-item"><span class="score-item-name">${names[k]||k}</span><div class="score-bar-wrap"><div class="score-bar" style="width:${v}%;background:${c}"></div></div><span class="score-item-val" style="color:${c}">${v}</span></div>`;
    }).join('') || '<div class="empty-state-sm">Log more metrics for breakdown.</div>';

    // Patterns
    document.getElementById('patternsOutput').innerHTML = (res.patterns||[]).length
      ? res.patterns.map(p => `<div class="pattern-item ${p.type}"><div class="pattern-title">${p.title}</div><div class="pattern-desc">${p.desc}</div></div>`).join('')
      : '<div class="empty-state-sm">Need more metric entries to detect patterns.</div>';

    // Suggestions
    document.getElementById('suggestionsOutput').innerHTML = (res.suggestions||[]).length
      ? res.suggestions.map(s => `<div class="suggestion-item"><span class="sug-icon">${s.icon}</span><div class="sug-text">${s.text}</div></div>`).join('')
      : '<div class="empty-state-sm">No suggestions yet.</div>';

    // Anomaly chart (BP)
    const bpAnomalies = res.anomalies?.bp_sys || [];
    const sorted = [...cachedMetrics].sort((a,b)=>new Date(a.loggedAt)-new Date(b.loggedAt));
    const bpVals = sorted.filter(m => m.bp_sys != null).map(m => parseFloat(m.bp_sys));
    const bpLabels = sorted.filter(m => m.bp_sys != null).map(m => new Date(m.loggedAt).toLocaleDateString('en-IN',{month:'short',day:'numeric'}));
    const ctx = document.getElementById('anomalyChart').getContext('2d');
    if (anomalyChartInst) anomalyChartInst.destroy();
    if (bpVals.length >= 3) {
      const ptColors = bpVals.map((_,i) => {
        const a = bpAnomalies.find(x => x.index === i);
        return a ? (a.severity === 'critical' ? '#fc8181' : '#f6ad55') : '#00d4b4';
      });
      const ptSizes = bpVals.map((_,i) => bpAnomalies.find(x=>x.index===i) ? 10 : 5);
      anomalyChartInst = new Chart(ctx, {
        type:'line',
        data:{labels:bpLabels, datasets:[{label:'Systolic BP', data:bpVals, borderColor:'#3b8bff', backgroundColor:'rgba(59,139,255,0.05)', pointBackgroundColor:ptColors, pointRadius:ptSizes, tension:0.4, fill:true, borderWidth:2}]},
        options:{responsive:true, maintainAspectRatio:false, scales:{y:{grid:{color:'rgba(30,51,84,0.8)'},ticks:{color:'#8fa8c8'}},x:{grid:{color:'rgba(30,51,84,0.4)'},ticks:{color:'#8fa8c8'}}}, plugins:{legend:{labels:{color:'#8fa8c8'}}}}
      });
      document.getElementById('anomalyList').innerHTML = bpAnomalies.length
        ? bpAnomalies.map(a => `<div class="anomaly-item anomaly-${a.severity}"><span>${a.severity==='critical'?'🔴':'🟡'}</span><span>Reading ${a.index+1}: <strong>${a.value} mmHg</strong> — Z-score ${a.z_score} (${a.severity})</span></div>`).join('')
        : '<div style="color:var(--green);font-size:13px;padding:8px 0">✅ No BP anomalies detected by IsolationForest.</div>';
    } else {
      document.getElementById('anomalyChart').parentElement.innerHTML = '<div class="empty-state-sm">Need 4+ BP readings for anomaly detection.</div>';
    }

    // Record summaries section
    try {
      const { records } = await Api.getRecords({ limit: 20 });
      const withContent = records.filter(r => r.content || r.notes);
      document.getElementById('recordSummaries').innerHTML = withContent.length
        ? withContent.map(r => `<div class="record-summary-card">
            <div class="rs-title">${ICONS[r.type]||'📄'} ${r.title} <span style="font-size:11px;color:var(--text3)">${r.date||''}</span></div>
            ${r.mlSummary ? buildSummaryHTML(r.mlSummary) : `<button class="btn btn-sm btn-teal" onclick="quickSummarize('${r._id}', this)">🧠 Generate ML Summary</button>`}
          </div>`).join('')
        : '<div class="empty-state-sm">Add text content to records to enable NLP summarization.</div>';
    } catch {}

  } catch (e) {
    document.getElementById('analysisBanner').style.display = 'flex';
    showToast('ML Analysis error: ' + e.message, 'error');
  }
}

async function quickSummarize(id, btn) {
  btn.innerHTML = '<span class="spinner"></span> Analyzing...'; btn.disabled = true;
  try {
    const sum = await Api.summarizeRecord(id);
    btn.parentElement.innerHTML = buildSummaryHTML(sum);
    showToast('Summary done!', 'success');
  } catch (e) {
    btn.innerHTML = '🧠 Generate ML Summary'; btn.disabled = false;
    showToast('Error: ' + e.message, 'error');
  }
}

function drawGauge(canvasId, score) {
  const c = document.getElementById(canvasId);
  if (!c) return;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const cx = c.width/2, cy = c.height-10, r = Math.min(c.width, c.height*2)/2 - 14;
  ctx.beginPath(); ctx.arc(cx,cy,r,Math.PI,2*Math.PI); ctx.strokeStyle='#1e3354'; ctx.lineWidth=16; ctx.lineCap='round'; ctx.stroke();
  const color = score>=80?'#68d391':score>=65?'#00d4b4':score>=50?'#f6ad55':'#fc8181';
  ctx.beginPath(); ctx.arc(cx,cy,r,Math.PI,Math.PI+(score/100)*Math.PI); ctx.strokeStyle=color; ctx.lineWidth=16; ctx.lineCap='round'; ctx.stroke();
}

// ── ALERTS ──────────────────────────────────────
async function loadAlerts() {
  document.getElementById('alertsList').innerHTML = '<div class="loading-box"><span class="spinner"></span> Loading...</div>';
  try {
    const alerts = await Api.getAlerts();
    renderAlertsList(alerts);
  } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

function filterAlerts(type, btn) {
  currentAlertFilter = type;
  document.querySelectorAll('#page-alerts .filter-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  Api.getAlerts().then(alerts => renderAlertsList(alerts));
}

function renderAlertsList(alerts) {
  const filtered = currentAlertFilter === 'all' ? alerts.filter(a=>!a.dismissed) : alerts.filter(a=>!a.dismissed && a.type===currentAlertFilter);
  const icons = { critical:'🔴', warning:'🟡', info:'🔵' };
  document.getElementById('alertsList').innerHTML = filtered.length
    ? filtered.map(a => `<div class="alert-item ${a.type}">
        <span class="alert-icon">${icons[a.type]||'⚠️'}</span>
        <div class="alert-content">
          <div class="alert-title">${a.title}</div>
          <div class="alert-desc">${a.message}</div>
          <div class="alert-meta">🗓 ${new Date(a.createdAt).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'})}</div>
          ${a.action ? `<div style="font-size:12px;color:var(--teal);margin-top:6px">💡 ${a.action}</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="alert-action" onclick="showPage('metrics')">Log Metrics</button>
            <button class="btn btn-sm btn-ghost" onclick="dismissAlert('${a._id}')">Dismiss</button>
          </div>
        </div>
      </div>`).join('')
    : `<div class="empty-big"><div class="empty-icon">✅</div><div class="empty-title">No ${currentAlertFilter==='all'?'':currentAlertFilter+' '}alerts</div><div class="empty-sub">Log health metrics to receive ML-generated alerts</div><button class="btn btn-primary" onclick="showPage('metrics')">Log Metrics</button></div>`;
}

async function dismissAlert(id) {
  try { await Api.dismissAlert(id); loadAlerts(); } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

async function clearDismissed() {
  try { await Api.clearDismissed(); loadAlerts(); showToast('Cleared.', 'success'); } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

// ── PREDICTION ──────────────────────────────────
async function runPrediction() {
  document.getElementById('predBanner').style.display = 'none';
  showToast('Running polynomial regression on your ML server...', 'success');
  try {
    const res = await Api.runPrediction();
    document.getElementById('predResults').style.display = 'block';

    // Risk warnings
    document.getElementById('riskWarnings').innerHTML = (res.risks||[]).length
      ? res.risks.map(r => `<div class="risk-item risk-${r.severity}">
          <div style="flex:1"><div class="risk-title">${r.title}</div><div class="risk-desc">${r.desc}</div><div style="font-size:12px;color:var(--teal);margin-top:5px">🛡 ${r.prevention}</div></div>
          <span class="risk-time">${r.timeframe}</span>
        </div>`).join('')
      : '<div style="color:var(--green);padding:12px;font-size:13px">✅ No significant risk factors predicted. Keep up the healthy habits!</div>';

    // Build forecast charts
    const sorted = [...cachedMetrics].sort((a,b)=>new Date(a.loggedAt)-new Date(b.loggedAt));
    const bpHist = sorted.filter(m=>m.bp_sys).map(m=>parseFloat(m.bp_sys));
    const gluHist = sorted.filter(m=>m.glucose).map(m=>parseFloat(m.glucose));
    const bpLabels = sorted.filter(m=>m.bp_sys).map(m=>new Date(m.loggedAt).toLocaleDateString('en-IN',{month:'short',day:'numeric'}));
    const gluLabels = sorted.filter(m=>m.glucose).map(m=>new Date(m.loggedAt).toLocaleDateString('en-IN',{month:'short',day:'numeric'}));
    const futureL = ['+30d','+60d','+90d'];
    const bpPred = res.predictions?.bp_sys;
    const gluPred = res.predictions?.glucose;

    if (predBPInst) predBPInst.destroy();
    predBPInst = new Chart(document.getElementById('predBPChart').getContext('2d'), {
      type:'line',
      data:{
        labels:[...bpLabels,...futureL],
        datasets:[
          {label:'Historical',data:[...bpHist,null,null,null],borderColor:'#00d4b4',backgroundColor:'rgba(0,212,180,0.07)',pointRadius:4,tension:0.4,fill:true,borderWidth:2},
          {label:'Predicted',data:[...bpHist.map(()=>null),bpPred?.d30,bpPred?.d60,bpPred?.d90],borderColor:'#f6ad55',backgroundColor:'rgba(246,173,85,0.07)',pointRadius:7,tension:0.4,fill:true,borderWidth:2,borderDash:[6,3]}
        ]
      },
      options:{responsive:true,maintainAspectRatio:false,scales:{y:{grid:{color:'rgba(30,51,84,0.8)'},ticks:{color:'#8fa8c8'}},x:{grid:{color:'rgba(30,51,84,0.4)'},ticks:{color:'#8fa8c8'}}},plugins:{legend:{labels:{color:'#8fa8c8'}}}}
    });

    if (predGlucoseInst) predGlucoseInst.destroy();
    predGlucoseInst = new Chart(document.getElementById('predGlucoseChart').getContext('2d'), {
      type:'line',
      data:{
        labels:[...gluLabels,...futureL],
        datasets:[
          {label:'Historical',data:[...gluHist,null,null,null],borderColor:'#9f7aea',backgroundColor:'rgba(159,122,234,0.07)',pointRadius:4,tension:0.4,fill:true,borderWidth:2},
          {label:'Predicted',data:[...gluHist.map(()=>null),gluPred?.d30,gluPred?.d60,gluPred?.d90],borderColor:'#fc8181',backgroundColor:'rgba(252,129,129,0.07)',pointRadius:7,tension:0.4,fill:true,borderWidth:2,borderDash:[6,3]}
        ]
      },
      options:{responsive:true,maintainAspectRatio:false,scales:{y:{grid:{color:'rgba(30,51,84,0.8)'},ticks:{color:'#8fa8c8'}},x:{grid:{color:'rgba(30,51,84,0.4)'},ticks:{color:'#8fa8c8'}}},plugins:{legend:{labels:{color:'#8fa8c8'}}}}
    });

    // Timeline
    document.getElementById('healthTimeline').innerHTML = (res.timeline||[]).map(item =>
      `<div class="tl-item"><div class="tl-dot tl-dot-${item.dot}"></div><div class="tl-time">${item.time}</div><div class="tl-title">${item.title}</div><div class="tl-desc">${item.desc}</div></div>`
    ).join('');

    // Preventions
    document.getElementById('preventions').innerHTML = (res.preventions||[]).map(p =>
      `<div class="prev-card"><div class="prev-icon">${p.icon}</div><div class="prev-title">${p.title}</div><div class="prev-desc">${p.desc}</div></div>`
    ).join('');

  } catch (e) {
    document.getElementById('predBanner').style.display = 'flex';
    showToast('Prediction error: ' + e.message, 'error');
  }
}

// ── SHARE ────────────────────────────────────────
async function generateShareCode() {
  try {
    const share = await Api.generateShare({
      level: document.getElementById('shareLevel').value,
      expiryHours: parseInt(document.getElementById('shareExpiry').value),
      label: document.getElementById('shareLabel').value || 'Unnamed'
    });
    document.getElementById('shareCodeValue').textContent = share.code;
    document.getElementById('shareCodeDisplay').style.display = 'block';
    loadShares();
    showToast('Share code generated!', 'success');
  } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

function copyCode() {
  navigator.clipboard.writeText(document.getElementById('shareCodeValue').textContent)
    .then(() => showToast('Copied! 📋', 'success'));
}

async function useAccessCode() {
  const code = document.getElementById('accessCodeInput').value.trim().toUpperCase();
  if (!code) return;
  const el = document.getElementById('accessResult');
  el.innerHTML = '<div class="loading-box"><span class="spinner"></span></div>';
  try {
    const data = await Api.accessByCode(code);
    el.innerHTML = `<div style="background:rgba(0,212,180,0.08);border:1px solid rgba(0,212,180,0.25);border-radius:var(--r2);padding:14px">
      <div style="font-weight:700;color:var(--teal);margin-bottom:8px">✅ Access Granted</div>
      <div style="font-size:13px">Patient: <strong>${data.owner?.name||'—'}</strong> (${data.owner?.hvId||'—'})</div>
      <div style="font-size:13px">Blood Group: <strong>${data.owner?.blood||'—'}</strong></div>
      <div style="font-size:12px;color:var(--text3);margin-top:4px">Access Level: ${data.level?.replace('_',' ')}</div>
      ${data.records?.length ? `<div style="margin-top:10px;font-size:13px;font-weight:600">${data.records.length} record(s) accessible</div>` : ''}
    </div>`;
  } catch (e) {
    el.innerHTML = `<div style="color:var(--red);font-size:13px;padding:8px 0">❌ ${e.message}</div>`;
  }
}

async function loadShares() {
  try {
    const shares = await Api.getMyShares();
    const active = shares.filter(s => new Date(s.expiresAt) > new Date());
    document.getElementById('activeShares').innerHTML = active.length
      ? active.map(s => `<div class="share-item">
          <div class="share-item-info">
            <div class="share-item-code">${s.code}</div>
            <div class="share-item-meta">${s.level?.replace('_',' ')} · ${s.label||'Unnamed'} · Expires ${new Date(s.expiresAt).toLocaleDateString('en-IN',{dateStyle:'medium'})}</div>
          </div>
          <button class="btn btn-sm btn-danger" onclick="revokeShare('${s._id}')">Revoke</button>
        </div>`).join('')
      : '<div class="empty-state-sm">No active share codes.</div>';
  } catch (e) { document.getElementById('activeShares').innerHTML = '<div class="empty-state-sm">Error loading shares.</div>'; }
}

async function revokeShare(id) {
  try { await Api.revokeShare(id); loadShares(); showToast('Revoked.', 'success'); }
  catch (e) { showToast('Error: ' + e.message, 'error'); }
}

// ── PROFILE ─────────────────────────────────────
async function loadProfile() {
  try {
    const p = await Api.getProfile();
    document.getElementById('profName').value = p.name||'';
    document.getElementById('profDOB').value = p.dob||'';
    document.getElementById('profGender').value = p.gender||'';
    document.getElementById('profBlood').value = p.blood||'';
    document.getElementById('profHeight').value = p.height||'';
    document.getElementById('profWeight').value = p.weight||'';
    document.getElementById('profAllergies').value = p.allergies||'';
    document.getElementById('profConditions').value = p.conditions||'';
    document.getElementById('profEmergency').value = p.emergency||'';
    const init = (p.name||'HV').split(' ').map(w=>w[0]).join('').toUpperCase().slice(0,2);
    document.getElementById('profileAvatarBig').textContent = init;
    document.getElementById('profileNameBig').textContent = p.name||'—';
    document.getElementById('profileIdBig').textContent = p.hvId||'—';
    const [recData, metrics] = await Promise.all([Api.getRecords({limit:1}), Api.getMetrics()]);
    document.getElementById('ps-records').textContent = recData.total||0;
    document.getElementById('ps-metrics').textContent = metrics.length;
    if (metrics.length) document.getElementById('ps-score').textContent = computeClientScore(metrics[metrics.length-1])||'—';
  } catch (e) { showToast('Error loading profile: ' + e.message, 'error'); }
}

async function saveProfile() {
  const body = {
    name: document.getElementById('profName').value,
    dob: document.getElementById('profDOB').value,
    gender: document.getElementById('profGender').value,
    blood: document.getElementById('profBlood').value,
    height: document.getElementById('profHeight').value,
    weight: document.getElementById('profWeight').value,
    allergies: document.getElementById('profAllergies').value,
    conditions: document.getElementById('profConditions').value,
    emergency: document.getElementById('profEmergency').value
  };
  try {
    const p = await Api.updateProfile(body);
    currentUser = { ...currentUser, ...p };
    updateSidebar();
    showToast('Profile saved! 👤', 'success');
  } catch (e) { showToast('Error: ' + e.message, 'error'); }
}

// ── MODAL ────────────────────────────────────────
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }
document.querySelectorAll('.modal-overlay').forEach(o => o.addEventListener('click', e => { if (e.target===o) o.classList.remove('open'); }));

// ── TOAST ────────────────────────────────────────
function showToast(msg, type='success') {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = `toast show ${type}`;
  setTimeout(() => t.classList.remove('show'), 3000);
}

// ── INIT ─────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const token = localStorage.getItem('hv_token');
  if (token) {
    Api.token = token;
    enterApp();
  }
  document.getElementById('recDate').value = new Date().toISOString().split('T')[0];
});
