#!/bin/bash
# HealthVault+ Startup Script

echo "🏥 HealthVault+ Startup"
echo "========================"

# Check Python
if ! command -v python3 &> /dev/null; then
  echo "❌ Python3 not found. Install Python 3.9+"
  exit 1
fi

# Check Node
if ! command -v node &> /dev/null; then
  echo "❌ Node.js not found. Install Node.js 18+"
  exit 1
fi

# Check MongoDB
if ! pgrep -x "mongod" > /dev/null; then
  echo "⚠  MongoDB not running. Trying to start..."
  sudo systemctl start mongod 2>/dev/null || sudo service mongod start 2>/dev/null || echo "   → Start MongoDB manually"
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Install Python deps if needed
if [ ! -d "$SCRIPT_DIR/ml/venv" ]; then
  echo "📦 Installing Python ML dependencies..."
  cd "$SCRIPT_DIR/ml"
  python3 -m venv venv
  source venv/bin/activate
  pip install -r requirements.txt -q
  echo "✅ Python deps installed"
fi

# Install Node deps if needed
if [ ! -d "$SCRIPT_DIR/backend/node_modules" ]; then
  echo "📦 Installing Node.js dependencies..."
  cd "$SCRIPT_DIR/backend"
  npm install --silent
  echo "✅ Node deps installed"
fi

# Start ML service in background
echo "🤖 Starting Python ML service on port 8000..."
cd "$SCRIPT_DIR/ml"
source venv/bin/activate 2>/dev/null || true
python3 app.py &
ML_PID=$!
echo "   ML PID: $ML_PID"

sleep 2

# Start Node backend
echo "🚀 Starting Node.js backend on port 5000..."
cd "$SCRIPT_DIR/backend"
node server.js &
NODE_PID=$!
echo "   Backend PID: $NODE_PID"

echo ""
echo "✅ HealthVault+ running!"
echo "   🌐 Open: http://localhost:5000"
echo "   🤖 ML:   http://localhost:8000/health"
echo ""
echo "Press Ctrl+C to stop both services."

# Wait for both
trap "kill $ML_PID $NODE_PID 2>/dev/null; echo 'Stopped.'; exit 0" INT TERM
wait
