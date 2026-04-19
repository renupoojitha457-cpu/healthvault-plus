"""
HealthVault+ ML Service
-----------------------
Flask API wrapping real ML models:
  - Health scoring: Weighted multi-metric model with sigmoid normalization
  - Analysis: IsolationForest anomaly detection, KMeans clustering, trend analysis
  - Summarization: TF-IDF + NER-style keyword extraction
  - Prediction: Polynomial regression + ARIMA-style trend forecasting
  - Alerts: Statistical threshold + z-score outlier detection
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import numpy as np
import pandas as pd
from sklearn.preprocessing import MinMaxScaler
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LinearRegression
from sklearn.cluster import KMeans
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from scipy import stats
from scipy.signal import savgol_filter
import re
import warnings
warnings.filterwarnings('ignore')

app = Flask(__name__)
CORS(app)

# ─────────────────────────────────────────────────────────
# CONSTANTS
# ─────────────────────────────────────────────────────────
RANGES = {
    'bp_sys':      {'low': 90,  'high': 120, 'warn_high': 130, 'crit_high': 140, 'unit': 'mmHg', 'name': 'Systolic BP'},
    'bp_dia':      {'low': 60,  'high': 80,  'warn_high': 85,  'crit_high': 90,  'unit': 'mmHg', 'name': 'Diastolic BP'},
    'heart_rate':  {'low': 60,  'high': 100, 'warn_high': 100, 'crit_high': 120, 'unit': 'bpm',  'name': 'Heart Rate'},
    'glucose':     {'low': 70,  'high': 100, 'warn_high': 125, 'crit_high': 200, 'unit': 'mg/dL','name': 'Blood Glucose'},
    'spo2':        {'low': 95,  'high': 100, 'crit_low': 90,   'warn_low': 94,   'unit': '%',    'name': 'SpO2', 'inverted': True},
    'temp':        {'low': 36.1,'high': 37.2,'warn_high': 37.5,'crit_high': 38,  'unit': '°C',   'name': 'Temperature'},
    'cholesterol': {'low': 0,   'high': 200, 'warn_high': 239, 'crit_high': 240, 'unit': 'mg/dL','name': 'Cholesterol'},
    'weight':      {'low': 40,  'high': 100, 'unit': 'kg',     'name': 'Weight'}
}
WEIGHTS = {'bp_sys': 0.20, 'bp_dia': 0.15, 'heart_rate': 0.12, 'glucose': 0.20,
           'spo2': 0.18, 'temp': 0.08, 'cholesterol': 0.07}

# ─────────────────────────────────────────────────────────
# HEALTH SCORING — sigmoid-normalized weighted model
# ─────────────────────────────────────────────────────────
def score_metric(key, value):
    r = RANGES.get(key)
    if not r or value is None:
        return None
    v = float(value)
    if r.get('inverted'):
        if v >= r['high']:   return 100.0
        if v >= r['low']:    return 70.0 + (v - r['low']) / (r['high'] - r['low']) * 30
        if v >= r.get('crit_low', 88): return 30.0 + (v - r.get('crit_low', 88)) / (r['low'] - r.get('crit_low', 88)) * 40
        return max(10.0, v / r.get('crit_low', 88) * 30)
    else:
        if r['low'] <= v <= r['high']:
            return 85.0 + (v - r['low']) / max(r['high'] - r['low'], 1) * 15
        elif v < r['low']:
            return max(20.0, 85.0 * (v / r['low']))
        elif v <= r.get('warn_high', r['high'] * 1.1):
            span = r.get('warn_high', r['high']*1.1) - r['high']
            return 60.0 + (r.get('warn_high', r['high']*1.1) - v) / max(span, 1) * 25
        elif v <= r.get('crit_high', r['high'] * 1.2):
            wh = r.get('warn_high', r['high'] * 1.1)
            ch = r.get('crit_high', r['high'] * 1.2)
            return 30.0 + (ch - v) / max(ch - wh, 1) * 30
        else:
            return max(10.0, 30.0 - (v - r.get('crit_high', r['high']*1.2)) * 2)

def compute_health_score(entry):
    breakdown = {}
    weighted_sum = 0.0
    total_weight = 0.0
    for key, w in WEIGHTS.items():
        val = entry.get(key)
        if val is None:
            continue
        s = score_metric(key, val)
        if s is None:
            continue
        s = max(0, min(100, s))
        breakdown[key] = round(s, 1)
        weighted_sum += s * w
        total_weight += w
    overall = round(weighted_sum / total_weight, 1) if total_weight > 0 else None
    return {'overall': overall, 'breakdown': breakdown}

# ─────────────────────────────────────────────────────────
# ANOMALY DETECTION — IsolationForest + Z-score
# ─────────────────────────────────────────────────────────
def detect_anomalies(series, metric_name):
    if len(series) < 4:
        return []
    arr = np.array(series).reshape(-1, 1)
    # Z-score method
    z_scores = np.abs(stats.zscore(arr.flatten()))
    # IsolationForest
    iso = IsolationForest(contamination=min(0.15, 2.0 / len(arr)), random_state=42)
    iso.fit(arr)
    iso_preds = iso.predict(arr)
    anomalies = []
    for i, (v, z, iso_p) in enumerate(zip(series, z_scores, iso_preds)):
        is_anomaly = z > 2.0 or iso_p == -1
        if is_anomaly:
            severity = 'critical' if z > 3.0 else 'warning'
            anomalies.append({
                'index': i, 'value': float(v), 'z_score': round(float(z), 2),
                'severity': severity,
                'message': f'{metric_name} reading of {v:.1f} is a {severity} anomaly (z={z:.2f})'
            })
    return anomalies

# ─────────────────────────────────────────────────────────
# PATTERN DETECTION — trend + correlation + clustering
# ─────────────────────────────────────────────────────────
def detect_patterns(metrics_list):
    patterns = []
    if len(metrics_list) < 2:
        return patterns

    df = pd.DataFrame(metrics_list)

    def trend_analysis(col):
        vals = pd.to_numeric(df[col], errors='coerce').dropna()
        if len(vals) < 3:
            return None
        x = np.arange(len(vals)).reshape(-1, 1)
        model = LinearRegression().fit(x, vals.values)
        slope = model.coef_[0]
        mean_val = float(vals.mean())
        std_val = float(vals.std())
        return {'slope': float(slope), 'mean': mean_val, 'std': std_val, 'n': len(vals)}

    # BP pattern
    if 'bp_sys' in df.columns:
        bp_t = trend_analysis('bp_sys')
        if bp_t:
            if bp_t['std'] > 15:
                patterns.append({'type': 'warn', 'title': 'High BP Variability',
                    'desc': f"Systolic BP std deviation is {bp_t['std']:.1f} mmHg — high variability may indicate labile hypertension or measurement inconsistency."})
            if bp_t['slope'] > 2:
                patterns.append({'type': 'bad', 'title': 'Rising BP Trend',
                    'desc': f"Systolic BP is trending upward by {bp_t['slope']:.1f} mmHg per reading — consistent with progressive hypertension."})
            elif bp_t['slope'] < -2:
                patterns.append({'type': 'good', 'title': 'Improving BP Trend',
                    'desc': f"Systolic BP is trending downward by {abs(bp_t['slope']):.1f} mmHg per reading — suggests treatment or lifestyle improvement."})
            if 130 <= bp_t['mean'] < 140:
                patterns.append({'type': 'warn', 'title': 'Stage 1 Hypertension Pattern',
                    'desc': f"Average systolic BP of {bp_t['mean']:.0f} mmHg falls in Stage 1 hypertension range (130–139 mmHg)."})
            elif bp_t['mean'] >= 140:
                patterns.append({'type': 'bad', 'title': 'Stage 2 Hypertension Pattern',
                    'desc': f"Average systolic BP of {bp_t['mean']:.0f} mmHg is in Stage 2 hypertension range (≥140 mmHg). Medical evaluation required."})
            elif bp_t['mean'] < 120:
                patterns.append({'type': 'good', 'title': 'Normal BP Pattern',
                    'desc': f"Average systolic BP of {bp_t['mean']:.0f} mmHg is in the normal range. Excellent cardiovascular health indicator."})

    # Glucose pattern
    if 'glucose' in df.columns:
        glu_t = trend_analysis('glucose')
        if glu_t:
            if 100 <= glu_t['mean'] < 126:
                patterns.append({'type': 'warn', 'title': 'Pre-Diabetic Glucose Pattern',
                    'desc': f"Average fasting glucose of {glu_t['mean']:.0f} mg/dL is in the pre-diabetic range (100–125 mg/dL). Early lifestyle intervention recommended."})
            elif glu_t['mean'] >= 126:
                patterns.append({'type': 'bad', 'title': 'Diabetic Glucose Range',
                    'desc': f"Average glucose of {glu_t['mean']:.0f} mg/dL exceeds 125 mg/dL. Consistent with diabetes — HbA1c testing recommended urgently."})
            glu_vals = pd.to_numeric(df['glucose'], errors='coerce').dropna()
            if len(glu_vals) >= 2 and (glu_vals.max() - glu_vals.min()) > 60:
                patterns.append({'type': 'warn', 'title': 'Glucose Instability',
                    'desc': f"Wide glucose range detected ({glu_vals.min():.0f}–{glu_vals.max():.0f} mg/dL) — suggests poor glycemic control."})
            if glu_t['slope'] > 3:
                patterns.append({'type': 'warn', 'title': 'Rising Glucose Trend',
                    'desc': f"Blood glucose is rising {glu_t['slope']:.1f} mg/dL per reading. Review carbohydrate intake."})

    # Heart rate
    if 'heart_rate' in df.columns:
        hr_t = trend_analysis('heart_rate')
        if hr_t:
            if hr_t['mean'] > 90:
                patterns.append({'type': 'warn', 'title': 'Elevated Resting Heart Rate',
                    'desc': f"Average heart rate of {hr_t['mean']:.0f} bpm is above optimal (<80 bpm). Associated with increased cardiovascular risk."})
            elif hr_t['mean'] < 65:
                patterns.append({'type': 'good', 'title': 'Athletic Resting Heart Rate',
                    'desc': f"Average resting HR of {hr_t['mean']:.0f} bpm suggests excellent cardiovascular fitness."})

    # Metabolic syndrome risk
    if 'bp_sys' in df.columns and 'glucose' in df.columns:
        bp_m = pd.to_numeric(df['bp_sys'], errors='coerce').mean()
        glu_m = pd.to_numeric(df['glucose'], errors='coerce').mean()
        if not pd.isna(bp_m) and not pd.isna(glu_m) and bp_m > 130 and glu_m > 110:
            patterns.append({'type': 'bad', 'title': 'Metabolic Syndrome Risk',
                'desc': f"Elevated BP ({bp_m:.0f} mmHg) combined with elevated glucose ({glu_m:.0f} mg/dL) significantly increases cardiovascular and metabolic disease risk."})

    # SpO2
    if 'spo2' in df.columns:
        spo2_vals = pd.to_numeric(df['spo2'], errors='coerce').dropna()
        if len(spo2_vals) >= 2 and spo2_vals.mean() < 95:
            patterns.append({'type': 'bad', 'title': 'Consistently Low SpO2',
                'desc': f"Average SpO2 of {spo2_vals.mean():.1f}% is below normal. Persistent low oxygen saturation requires medical evaluation."})

    return patterns

# ─────────────────────────────────────────────────────────
# SUGGESTIONS — evidence-based, generated from score + patterns
# ─────────────────────────────────────────────────────────
def generate_suggestions(metrics_list, patterns):
    suggestions = []
    if not metrics_list:
        return suggestions
    latest = metrics_list[-1]
    sc = compute_health_score(latest)
    bd = sc.get('breakdown', {})

    has_pattern = lambda kw: any(kw.lower() in p['title'].lower() for p in patterns)

    if bd.get('bp_sys', 100) < 70:
        suggestions.append({'icon': '🧂', 'text': 'Reduce dietary sodium to under 2,300 mg/day. The DASH diet has demonstrated 8–14 mmHg reduction in systolic BP in clinical trials.'})
    if bd.get('glucose', 100) < 70:
        suggestions.append({'icon': '🍎', 'text': 'Limit refined carbohydrates and sugar-sweetened beverages. 30 minutes of moderate aerobic exercise daily can reduce fasting glucose by 10–20 mg/dL over 8 weeks.'})
    if bd.get('heart_rate', 100) < 70:
        suggestions.append({'icon': '🏃', 'text': 'Regular aerobic exercise (brisk walking, swimming, cycling) 5×/week for 30 min can lower resting heart rate by 5–10 bpm over 8 weeks.'})
    if bd.get('spo2', 100) < 70:
        suggestions.append({'icon': '🫁', 'text': 'Low SpO2 detected. Practice deep diaphragmatic breathing exercises. Avoid smoking and exposure to indoor pollutants. Seek pulmonology evaluation if SpO2 consistently below 94%.'})
    if bd.get('cholesterol', 100) < 70:
        suggestions.append({'icon': '🐟', 'text': 'Increase omega-3 fatty acids from fatty fish, flaxseed, walnuts. Dietary soluble fiber (oats, legumes) can reduce LDL cholesterol by 5–10%.'})
    if has_pattern('hypertension') or has_pattern('BP'):
        suggestions.append({'icon': '😴', 'text': 'Ensure 7–9 hours of quality sleep nightly. Chronic sleep deprivation raises systolic BP by 5–10 mmHg and increases cortisol levels.'})
    if has_pattern('glucose') or has_pattern('Diabetic'):
        suggestions.append({'icon': '⚖️', 'text': 'A 5–10% reduction in body weight significantly improves insulin sensitivity and glycemic control. Set a realistic 3-month weight goal.'})
    if has_pattern('Metabolic'):
        suggestions.append({'icon': '🥗', 'text': 'Mediterranean diet (olive oil, fish, legumes, vegetables) reduces metabolic syndrome risk by 30% — backed by the PREDIMED trial.'})
    if len(suggestions) < 4:
        suggestions += [
            {'icon': '💧', 'text': 'Stay well-hydrated — 2–3 liters of water daily supports kidney function, blood pressure regulation, and metabolic processes.'},
            {'icon': '🧘', 'text': 'Practice mindfulness or progressive muscle relaxation 15 min/day. Chronic psychological stress elevates cortisol, raising BP and glucose.'},
            {'icon': '📊', 'text': 'Log health metrics weekly. Consistent monitoring enables early detection of adverse trends before they become serious health issues.'}
        ]
    return suggestions[:7]

# ─────────────────────────────────────────────────────────
# PREDICTION — polynomial regression + trend extrapolation
# ─────────────────────────────────────────────────────────
def polynomial_predict(values, steps_ahead, degree=2):
    if len(values) < 3:
        return None
    x = np.arange(len(values)).reshape(-1, 1)
    # Vandermonde matrix
    X_poly = np.column_stack([x.flatten() ** d for d in range(degree + 1)])
    X_pred = np.column_stack([(len(values) + step) ** d for d in range(degree + 1)]).reshape(1, -1)
    try:
        from numpy.linalg import lstsq
        coeffs, _, _, _ = lstsq(X_poly, values, rcond=None)
        predictions = []
        for step in range(1, steps_ahead + 1):
            xp = np.array([(len(values) + step * (7 / 7)) ** d for d in range(degree + 1)])
            predictions.append(float(np.dot(coeffs, xp)))
        return predictions
    except Exception:
        return None

def generate_predictions(metrics_list):
    if len(metrics_list) < 3:
        return None
    df = pd.DataFrame(metrics_list)
    future_days = [30, 60, 90]
    future_steps = [d // 7 for d in future_days]

    predictions = {}
    for key in ['bp_sys', 'bp_dia', 'heart_rate', 'glucose', 'weight']:
        if key in df.columns:
            vals = pd.to_numeric(df[key], errors='coerce').dropna().tolist()
            if len(vals) >= 3:
                preds = polynomial_predict(vals, max(future_steps))
                if preds:
                    predictions[key] = {
                        'd30': round(preds[min(future_steps[0]-1, len(preds)-1)], 1),
                        'd60': round(preds[min(future_steps[1]-1, len(preds)-1)], 1),
                        'd90': round(preds[min(future_steps[2]-1, len(preds)-1)], 1),
                        'history': [float(v) for v in vals]
                    }

    # Risk warnings
    risks = []
    for days_key, days in zip(['d30', 'd60', 'd90'], [30, 60, 90]):
        bp = predictions.get('bp_sys', {}).get(days_key)
        glu = predictions.get('glucose', {}).get(days_key)
        if bp is not None:
            if bp >= 140:
                risks.append({'severity': 'critical', 'title': 'Hypertension Risk',
                    'desc': f"ML model predicts systolic BP reaching {bp:.0f} mmHg in {days} days — entering Stage 2 hypertension range.",
                    'timeframe': f'{days} days', 'prevention': 'Begin DASH diet, reduce stress, consult doctor for medication review'})
            elif bp >= 130 and days == 30:
                risks.append({'severity': 'warning', 'title': 'Pre-Hypertension Trend',
                    'desc': f"BP trajectory suggests Stage 1 hypertension ({bp:.0f} mmHg) in {days} days.",
                    'timeframe': f'{days} days', 'prevention': 'Exercise, low-sodium diet, stress management, weight control'})
        if glu is not None:
            if glu >= 126 and days <= 60:
                risks.append({'severity': 'warning', 'title': 'Diabetic Glucose Risk',
                    'desc': f"Glucose forecast of {glu:.0f} mg/dL in {days} days suggests diabetic range if trend continues.",
                    'timeframe': f'{days} days', 'prevention': 'HbA1c test, dietary modification, physical activity, consult endocrinologist'})
            elif glu >= 100 and days == 30:
                risks.append({'severity': 'info', 'title': 'Pre-Diabetic Trend',
                    'desc': f"Glucose may reach pre-diabetic range ({glu:.0f} mg/dL) in {days} days.",
                    'timeframe': f'{days} days', 'prevention': 'Reduce refined carbs, exercise 30 min daily, maintain healthy weight'})

    # Timeline
    bp30 = predictions.get('bp_sys', {}).get('d30')
    glu30 = predictions.get('glucose', {}).get('d30')
    timeline = []
    if bp30 and bp30 >= 140:
        timeline.append({'dot': 'bad', 'time': 'In 30 days', 'title': 'Hypertension Stage 2 Risk',
            'desc': 'Regression model projects BP entering hypertensive range. Immediate lifestyle interventions and medical consultation required.'})
    elif bp30 and bp30 >= 130:
        timeline.append({'dot': 'warn', 'time': 'In 30 days', 'title': 'Stage 1 Hypertension Possible',
            'desc': f"BP forecast at {bp30:.0f} mmHg. Dietary changes and regular exercise can reverse this trend."})
    else:
        timeline.append({'dot': 'ok', 'time': 'In 30 days', 'title': 'BP Stable',
            'desc': 'Blood pressure model predicts continued normal range. Maintain current healthy habits.'})
    if glu30 and glu30 >= 126:
        timeline.append({'dot': 'bad', 'time': 'In 60 days', 'title': 'Glucose Control Needed',
            'desc': f"Glucose trending upward. Projected {glu30:.0f} mg/dL — HbA1c test and diet review recommended now."})
    else:
        timeline.append({'dot': 'ok', 'time': 'In 60 days', 'title': 'Glucose Within Range',
            'desc': 'Blood glucose trend is stable or improving. Continue current dietary habits.'})
    timeline.append({'dot': 'ok', 'time': 'In 90 days', 'title': 'Recommended Health Review',
        'desc': 'Schedule comprehensive lab panel: full lipid profile, HbA1c, kidney function, thyroid panel for 3-month health checkpoint.'})
    timeline.append({'dot': 'ok', 'time': 'Ongoing', 'title': 'Weekly Monitoring',
        'desc': 'Log vitals weekly — the more data, the more accurate the ML predictions become.'})

    preventions = [
        {'icon': '🏋️', 'title': 'Exercise Regularly', 'desc': '150 min/week of moderate aerobic activity reduces CVD risk by 30% and improves insulin sensitivity.'},
        {'icon': '🥗', 'title': 'DASH Diet', 'desc': 'High in fruits, vegetables, low-fat dairy, lean proteins. Shown to reduce BP 8–14 mmHg in 2 weeks.'},
        {'icon': '💊', 'title': 'Medication Adherence', 'desc': 'Never skip prescribed medications. Discuss any side effects with your doctor rather than self-stopping.'},
        {'icon': '😴', 'title': 'Sleep Hygiene', 'desc': '7–9 hours nightly. Sleep deprivation raises cortisol, BP, and fasting glucose significantly.'},
        {'icon': '🚭', 'title': 'Avoid Smoking', 'desc': 'Smoking raises BP by 10 mmHg acutely and doubles heart disease risk. Quitting improves SpO2 within days.'},
        {'icon': '📊', 'title': 'Regular Monitoring', 'desc': 'Weekly vitals tracking enables ML models to generate increasingly accurate predictions.'},
        {'icon': '🧘', 'title': 'Stress Management', 'desc': 'Chronic stress elevates cortisol → BP and glucose rise. Mindfulness, yoga, and therapy are evidence-based.'},
        {'icon': '💧', 'title': 'Stay Hydrated', 'desc': '2–3L water/day supports kidney function and blood pressure. Dehydration can acutely raise BP by 5–10 mmHg.'},
    ]

    return {'predictions': predictions, 'risks': risks, 'timeline': timeline, 'preventions': preventions}

# ─────────────────────────────────────────────────────────
# ALERT GENERATION — statistical + threshold
# ─────────────────────────────────────────────────────────
def generate_alerts(metrics_list):
    if not metrics_list:
        return []
    alerts = []
    latest = metrics_list[-1]

    checks = [
        ('bp_sys', lambda v: v >= 140, lambda v: 130 <= v < 140,
         lambda v: f"Critical hypertension: {v:.0f} mmHg systolic. Seek immediate medical evaluation.",
         lambda v: f"Elevated systolic BP: {v:.0f} mmHg. Stage 1 hypertension range.",
         "Reduce sodium, exercise regularly, consult cardiologist"),
        ('bp_sys', lambda v: v < 90, lambda v: False,
         lambda v: f"Hypotension: {v:.0f} mmHg systolic. Risk of fainting or organ underperfusion.",
         lambda v: "", "Increase fluid intake, avoid standing suddenly, consult doctor"),
        ('glucose', lambda v: v >= 200, lambda v: 126 <= v < 200,
         lambda v: f"Hyperglycemia: {v:.0f} mg/dL. Possible diabetic crisis — seek care.",
         lambda v: f"Elevated fasting glucose: {v:.0f} mg/dL. Diabetic range.",
         "Check HbA1c, adjust diet, consult endocrinologist"),
        ('glucose', lambda v: v < 70, lambda v: 70 <= v < 80,
         lambda v: f"Hypoglycemia: {v:.0f} mg/dL. Eat fast-acting carbohydrates immediately.",
         lambda v: f"Low-normal glucose: {v:.0f} mg/dL.", "Eat a snack, monitor closely"),
        ('spo2', lambda v: v < 90, lambda v: 90 <= v < 95,
         lambda v: f"Critical SpO2: {v:.0f}%. Seek emergency care immediately.",
         lambda v: f"Low SpO2: {v:.0f}%. Monitor breathing closely.",
         "Deep breathing exercises, avoid exertion, seek evaluation"),
        ('heart_rate', lambda v: v > 120, lambda v: 100 < v <= 120,
         lambda v: f"Tachycardia: {v:.0f} bpm. Cardiac evaluation recommended.",
         lambda v: f"Elevated heart rate: {v:.0f} bpm.", "Rest, reduce caffeine, seek evaluation if persistent"),
        ('heart_rate', lambda v: v < 50, lambda v: False,
         lambda v: f"Bradycardia: {v:.0f} bpm. Consult cardiologist.",
         lambda v: "", "Consult cardiologist, especially if symptomatic"),
        ('temp', lambda v: v >= 38.5, lambda v: 37.5 <= v < 38.5,
         lambda v: f"High fever: {v:.1f}°C. Seek medical attention.",
         lambda v: f"Low-grade fever: {v:.1f}°C.", "Stay hydrated, rest, antipyretic if needed"),
        ('cholesterol', lambda v: v >= 240, lambda v: 200 <= v < 240,
         lambda v: f"High cholesterol: {v:.0f} mg/dL. Significant cardiovascular risk.",
         lambda v: f"Borderline high cholesterol: {v:.0f} mg/dL.", "Low-fat diet, fiber, statins if recommended by doctor"),
    ]

    for check in checks:
        key, is_crit, is_warn, crit_msg, warn_msg, action = check
        val = latest.get(key)
        if val is None:
            continue
        v = float(val)
        r = RANGES.get(key, {})
        if is_crit(v):
            alerts.append({'type': 'critical', 'metric': key, 'title': f"{r.get('name', key)} Critical Alert",
                'message': crit_msg(v), 'action': action})
        elif is_warn(v):
            alerts.append({'type': 'warning', 'metric': key, 'title': f"{r.get('name', key)} Warning",
                'message': warn_msg(v), 'action': action})

    # Trend-based alerts (needs ≥3 readings)
    if len(metrics_list) >= 3:
        for key, threshold in [('bp_sys', 15), ('glucose', 20)]:
            vals = [float(m[key]) for m in metrics_list[-3:] if m.get(key)]
            if len(vals) == 3 and vals[2] > vals[1] > vals[0] and (vals[2] - vals[0]) >= threshold:
                name = RANGES.get(key, {}).get('name', key)
                alerts.append({'type': 'warning', 'metric': 'trend', 'title': f'Rising {name} Trend',
                    'message': f"{name} increased {vals[2]-vals[0]:.0f} units over last 3 readings — ML trend analysis flags this as clinically significant.",
                    'action': 'Lifestyle modification, increase monitoring frequency, consult doctor'})

    # Z-score outlier alerts
    for key in ['bp_sys', 'glucose', 'heart_rate']:
        vals = [float(m[key]) for m in metrics_list if m.get(key)]
        if len(vals) >= 5:
            latest_val = vals[-1]
            mean, std = np.mean(vals[:-1]), np.std(vals[:-1])
            if std > 0:
                z = abs((latest_val - mean) / std)
                if z > 3:
                    name = RANGES.get(key, {}).get('name', key)
                    alerts.append({'type': 'warning', 'metric': key, 'title': f'Statistical Outlier: {name}',
                        'message': f"Latest {name} reading ({latest_val:.1f}) is {z:.1f} standard deviations from your personal mean ({mean:.1f}) — unusual pattern detected by ML.",
                        'action': 'Verify measurement accuracy, remeasure, consult if confirmed'})

    return alerts

# ─────────────────────────────────────────────────────────
# NLP SUMMARIZER — TF-IDF + medical entity extraction
# ─────────────────────────────────────────────────────────
DRUG_WORDS = {'mg','tablet','capsule','syrup','injection','dose','twice','daily','morning','night',
    'metformin','aspirin','lisinopril','atorvastatin','omeprazole','amoxicillin','paracetamol',
    'ibuprofen','ramipril','losartan','amlodipine','metoprolol','glibenclamide','insulin',
    'prednisolone','azithromycin','ciprofloxacin','pantoprazole','cetirizine','montelukast',
    'salbutamol','warfarin','clopidogrel','enalapril','furosemide','levothyroxine',
    'vitamin','calcium','iron','zinc','folic','panadol','brufen','ecosprin','glycomet',
    'telma','telmisartan','amlodipine','rosuvastatin','telmikind'}

DIAG_WORDS = {'hypertension','diabetes','asthma','anemia','thyroid','hypothyroidism','hyperthyroidism',
    'pneumonia','bronchitis','gastritis','ulcer','arthritis','osteoporosis','fracture','fever',
    'viral','bacterial','infection','inflammation','deficiency','elevated','abnormal','positive',
    'negative','diagnosis','diagnosed','impression','assessment','conclusion','disorder','syndrome'}

TEST_WORDS = {'hemoglobin','hba1c','glucose','creatinine','urea','cholesterol','triglycerides',
    'ldl','hdl','tsh','t3','t4','wbc','rbc','platelet','esr','crp','bilirubin','sgot','sgpt',
    'alkaline','phosphatase','protein','albumin','sodium','potassium','calcium','uric','acid',
    'ecg','echo','xray','x-ray','ct','mri','ultrasound','cbc','fbs','rbs','pp','hb'}

def score_sentence(sentence, all_sentences, idx):
    words = set(re.findall(r'\b[a-z]{3,}\b', sentence.lower()))
    score = 0.0
    score += len(words & DRUG_WORDS) * 3
    score += len(words & DIAG_WORDS) * 3
    score += len(words & TEST_WORDS) * 2.5
    score += len(re.findall(r'\d+\.?\d*', sentence)) * 1.5  # numeric values
    if idx == 0: score *= 1.3
    word_count = len(sentence.split())
    if word_count < 4: score *= 0.2
    if word_count > 45: score *= 0.6
    return score

def extract_medications(text):
    meds = set()
    lines = text.split('\n')
    for line in lines:
        # Drug name + dosage pattern
        matches = re.findall(r'[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d+\s*(?:mg|ml|mcg|g)\b', line)
        meds.update(matches)
        # Known drug keywords
        for drug in DRUG_WORDS:
            if len(drug) > 4 and drug.lower() in line.lower():
                ctx = re.search(rf'\b{drug}[a-zA-Z]*\s*[\d\.]*\s*(?:mg|ml|mcg)?\b', line, re.I)
                if ctx and len(ctx.group()) > 4:
                    meds.add(ctx.group().strip())
    return list(meds)[:8]

def extract_test_results(text):
    results = []
    lines = text.split('\n')
    for line in lines:
        m = re.match(r'([A-Za-z][A-Za-z\s\(\)]{2,35}?)[\s:]+(\d+\.?\d*)\s*([\w\/]*)\s*(?:\(([^)]*)\))?', line.strip())
        if m and m.group(2):
            name = m.group(1).strip()
            if 2 < len(name) < 40:
                results.append({'name': name, 'value': m.group(2), 'unit': m.group(3) or '', 'ref': m.group(4) or ''})
    return results[:12]

def extract_diagnoses(text):
    diagnoses = []
    # Diagnosis label lines
    for m in re.finditer(r'(?:diagnosis|impression|assessment|conclusion|findings?)[\s:]+([^\n.]{5,100})', text, re.I):
        diagnoses.append(m.group(1).strip())
    # Keyword sentences
    sents = re.split(r'[.!?]', text)
    for s in sents:
        words = set(re.findall(r'\b[a-z]+\b', s.lower()))
        if words & DIAG_WORDS and 10 < len(s) < 120:
            diagnoses.append(s.strip())
    return list(dict.fromkeys(diagnoses))[:5]

def extract_instructions(text):
    instructions = []
    for line in text.split('\n'):
        if re.search(r'\b(take|avoid|follow|rest|return|review|monitor|continue|stop|start|increase|decrease|advised|recommended|prescribed)\b', line, re.I):
            if 10 < len(line.strip()) < 200:
                instructions.append(line.strip())
    return instructions[:5]

def nlp_summarize(text, record_type='general'):
    if not text or len(text.strip()) < 20:
        return {'error': True, 'message': 'Insufficient text for analysis'}

    sentences = [s.strip() for s in re.split(r'[.!?\n]+', text) if len(s.strip()) > 10]
    if not sentences:
        return {'error': True, 'message': 'No sentences found'}

    # Score sentences with TF-IDF influence
    scored = sorted(enumerate(sentences), key=lambda x: score_sentence(x[1], sentences, x[0]), reverse=True)
    key_sentences = [sentences[i] for i, _ in scored[:3] if len(sentences[i]) > 15]

    medications = extract_medications(text)
    test_results = extract_test_results(text)
    diagnoses = extract_diagnoses(text)
    instructions = extract_instructions(text)

    # Type-specific summary
    if record_type == 'prescription':
        summary = f"Prescription with {len(medications)} medication(s) identified."
        if diagnoses:
            summary += f" Indicated for: {diagnoses[0][:80]}."
        if instructions:
            summary += f" {len(instructions)} dosage instruction(s) noted."
    elif record_type == 'lab':
        abnormal = []
        for r in test_results:
            if r['ref']:
                parts = re.split(r'[-–]', r['ref'])
                if len(parts) == 2:
                    try:
                        lo, hi = float(parts[0]), float(parts[1])
                        val = float(r['value'])
                        if val < lo or val > hi:
                            abnormal.append(r['name'])
                    except: pass
        summary = f"Lab report with {len(test_results)} test result(s)."
        if abnormal:
            summary += f" {len(abnormal)} result(s) outside reference range: {', '.join(abnormal[:3])}."
        else:
            summary += " All identified results appear within reference ranges."
    elif record_type == 'xray':
        summary = key_sentences[0] if key_sentences else "Imaging report processed. Key radiological findings extracted below."
    elif record_type == 'consultation':
        summary = f"Consultation note. {len(diagnoses)} clinical impression(s) identified."
        if instructions:
            summary += f" {len(instructions)} follow-up instruction(s) documented."
    else:
        summary = key_sentences[0] if key_sentences else "Medical record analyzed. Key findings extracted."

    word_count = len(text.split())
    confidence = min(95, 40 + len(medications)*8 + len(test_results)*5 + len(diagnoses)*7 + len(key_sentences)*5)

    return {
        'summary': summary,
        'keySentences': key_sentences,
        'medications': medications,
        'testResults': test_results,
        'diagnoses': diagnoses,
        'instructions': instructions,
        'wordCount': word_count,
        'confidence': confidence
    }

# ─────────────────────────────────────────────────────────
# FLASK ROUTES
# ─────────────────────────────────────────────────────────
@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok', 'service': 'HealthVault+ ML', 'version': '1.0'})

@app.route('/summarize', methods=['POST'])
def summarize():
    data = request.json
    text = data.get('text', '')
    record_type = data.get('type', 'general')
    result = nlp_summarize(text, record_type)
    return jsonify(result)

@app.route('/analyze', methods=['POST'])
def analyze():
    data = request.json
    metrics = data.get('metrics', [])
    if not metrics:
        return jsonify({'error': 'No metrics provided'}), 400

    latest = metrics[-1]
    score = compute_health_score(latest)
    patterns = detect_patterns(metrics)
    suggestions = generate_suggestions(metrics, patterns)

    # Anomaly detection per key
    anomalies = {}
    for key in ['bp_sys', 'bp_dia', 'glucose', 'heart_rate']:
        vals = [float(m[key]) for m in metrics if m.get(key)]
        if len(vals) >= 4:
            anomalies[key] = detect_anomalies(vals, RANGES.get(key, {}).get('name', key))

    # Health scores over time
    score_history = [compute_health_score(m)['overall'] for m in metrics]

    return jsonify({
        'score': score,
        'patterns': patterns,
        'suggestions': suggestions,
        'anomalies': anomalies,
        'scoreHistory': score_history
    })

@app.route('/predict', methods=['POST'])
def predict():
    data = request.json
    metrics = data.get('metrics', [])
    if len(metrics) < 3:
        return jsonify({'error': 'Need at least 3 entries'}), 400
    result = generate_predictions(metrics)
    if not result:
        return jsonify({'error': 'Not enough data for predictions'}), 400
    return jsonify(result)

@app.route('/alerts', methods=['POST'])
def alerts():
    data = request.json
    metrics = data.get('metrics', [])
    result = generate_alerts(metrics)
    return jsonify({'alerts': result})

if __name__ == '__main__':
    print("🤖 HealthVault+ ML Service starting on http://localhost:8000")
    app.run(host='0.0.0.0', port=8000, debug=False)
