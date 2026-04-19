// ================================================
// HealthVault+ API Client
// All calls to the Node.js backend
// ================================================

const API_BASE = window.location.origin + '/api';

const Api = {
  token: localStorage.getItem('hv_token'),

  headers() {
    return {
      'Content-Type': 'application/json',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {})
    };
  },

  async req(method, path, body = null) {
    const opts = { method, headers: this.headers() };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(API_BASE + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },

  async upload(path, formData) {
    const res = await fetch(API_BASE + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}` },
      body: formData
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },

  // Auth
  login: (email, password) => Api.req('POST', '/auth/login', { email, password }),
  register: (name, email, password) => Api.req('POST', '/auth/register', { name, email, password }),
  getMe: () => Api.req('GET', '/auth/me'),

  // Records
  getRecords: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return Api.req('GET', `/records${q ? '?' + q : ''}`);
  },
  getRecord: (id) => Api.req('GET', `/records/${id}`),
  createRecord: (formData) => Api.upload('/records', formData),
  deleteRecord: (id) => Api.req('DELETE', `/records/${id}`),
  summarizeRecord: (id) => Api.req('POST', `/records/${id}/summarize`),

  // Metrics
  getMetrics: () => Api.req('GET', '/metrics'),
  logMetrics: (data) => Api.req('POST', '/metrics', data),
  deleteMetric: (id) => Api.req('DELETE', `/metrics/${id}`),

  // Alerts
  getAlerts: () => Api.req('GET', '/alerts'),
  dismissAlert: (id) => Api.req('PUT', `/alerts/${id}/dismiss`),
  clearDismissed: () => Api.req('DELETE', '/alerts/dismissed'),

  // Share
  generateShare: (data) => Api.req('POST', '/share/generate', data),
  getMyShares: () => Api.req('GET', '/share/mine'),
  revokeShare: (id) => Api.req('PUT', `/share/${id}/revoke`),
  accessByCode: (code) => Api.req('POST', '/share/access', { code }),

  // Profile
  getProfile: () => Api.req('GET', '/profile'),
  updateProfile: (data) => Api.req('PUT', '/profile', data),

  // ML
  runAnalysis: () => Api.req('POST', '/ml/analyze'),
  runPrediction: () => Api.req('POST', '/ml/predict'),
  mlStatus: () => Api.req('GET', '/ml/status'),
};
