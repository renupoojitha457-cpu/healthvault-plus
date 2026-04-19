# HealthVault+ 🏥
### Full-Stack Personal Health Intelligence Platform

---

## Architecture

```
healthvault-plus/
├── backend/          ← Node.js + Express + MongoDB
│   ├── server.js
│   ├── routes/       ← auth, records, metrics, alerts, share, profile, ml
│   ├── models/       ← User, Record, Metrics, Alert, Share
│   └── middleware/   ← JWT auth
├── ml/               ← Python Flask ML Service
│   ├── app.py        ← scikit-learn models, NLP summarizer
│   └── requirements.txt
└── frontend/         ← Vanilla JS + Chart.js (served by Node)
    ├── index.html
    ├── css/style.css
    └── js/api.js + app.js
```

---

## ML Stack (all your own — no external AI APIs)

| Feature | Algorithm |
|---|---|
| Health Scoring | Weighted multi-metric sigmoid normalization |
| Anomaly Detection | IsolationForest (scikit-learn) + Z-score |
| Pattern Detection | LinearRegression trends + statistical correlation |
| Future Prediction | Polynomial regression (numpy lstsq) |
| Alerts | Statistical thresholds + Z-score outlier detection |
| Record Summary | TF-IDF sentence scoring + medical NER extraction |
| Suggestions | Evidence-based rule engine from detected patterns |

---

## Requirements

- **Node.js** v18+ 
- **MongoDB** v6+ (local or MongoDB Atlas)
- **Python** 3.9+

---

## Setup & Run

### 1. MongoDB
```bash
# Install MongoDB locally (Ubuntu/Debian)
sudo apt-get install -y mongodb
sudo systemctl start mongodb

# Or use MongoDB Atlas (free tier) — update MONGODB_URI in .env
```

### 2. Backend (Node.js)
```bash
cd backend
npm install
cp .env .env.local   # Edit with your settings if needed

# .env defaults:
# PORT=5000
# MONGODB_URI=mongodb://localhost:27017/healthvault
# JWT_SECRET=your_super_secret_jwt_key_change_this_in_production
# ML_SERVICE_URL=http://localhost:8000

npm start
# → Server runs at http://localhost:5000
```

### 3. ML Service (Python)
```bash
cd ml
pip install -r requirements.txt
python app.py
# → ML server runs at http://localhost:8000
```

### 4. Open in browser
```
http://localhost:5000
```

---

## Demo Account
After starting, register a new account or use the demo credentials shown on the login screen.

---

## API Endpoints

### Auth
- `POST /api/auth/register` — Register new user
- `POST /api/auth/login`    — Login
- `GET  /api/auth/me`       — Get current user

### Records
- `GET    /api/records`          — List records (filter: type, search)
- `POST   /api/records`          — Create record (multipart with optional file)
- `GET    /api/records/:id`      — Get single record
- `PUT    /api/records/:id`      — Update record
- `DELETE /api/records/:id`      — Delete record
- `POST   /api/records/:id/summarize` — ML summarize (calls Python service)

### Metrics
- `GET    /api/metrics`     — All metric entries
- `POST   /api/metrics`     — Log new entry (auto-generates ML alerts)
- `DELETE /api/metrics/:id` — Delete entry

### Alerts
- `GET    /api/alerts`           — All alerts
- `PUT    /api/alerts/:id/dismiss` — Dismiss alert
- `DELETE /api/alerts/dismissed` — Clear dismissed

### ML
- `POST /api/ml/analyze`  — Full analysis (calls Python)
- `POST /api/ml/predict`  — 30/60/90-day predictions
- `GET  /api/ml/status`   — Check if Python ML is online

### Share
- `POST /api/share/generate`   — Create access code
- `GET  /api/share/mine`       — My active codes
- `PUT  /api/share/:id/revoke` — Revoke code
- `POST /api/share/access`     — Access data by code (public)

### Profile
- `GET /api/profile` — Get profile
- `PUT /api/profile` — Update profile

---

## Python ML API Endpoints

- `GET  /health`     — Status check
- `POST /summarize`  — NLP summarize a record
- `POST /analyze`    — Full health analysis
- `POST /predict`    — Polynomial regression predictions
- `POST /alerts`     — Generate ML alerts from metrics

---

## Production Deployment

### Environment variables to change
```
JWT_SECRET=<generate a strong random 64-char string>
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/healthvault
NODE_ENV=production
ML_SERVICE_URL=http://your-ml-server:8000
```

### Run with PM2
```bash
npm install -g pm2
# Backend
cd backend && pm2 start server.js --name healthvault-backend
# ML
cd ml && pm2 start "python app.py" --name healthvault-ml
pm2 save && pm2 startup
```

### Nginx reverse proxy (optional)
```nginx
server {
    listen 80;
    server_name yourdomain.com;
    location / {
        proxy_pass http://localhost:5000;
    }
}
```
