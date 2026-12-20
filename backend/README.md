# The HandType Cricket — Backend API

FastAPI + SQLAlchemy backend for anonymous players, strictly validated match uploads, lifetime stats, and mode/period leaderboards.

## Features

- **Anonymous Players:** Random bearer tokens generated on signup and stored only as SHA-256 hashes. No email, password, or personal data required.
- **Nickname Filtering:** Enforces 3–16 character alphanumeric/space/underscore nicknames checked against `app/blocklist.txt`.
- **Strict Match Validation:** Recomputes scores, wickets, outs, ball numbering, and mode rules (`classic`, `timed`, `superover`) on every upload.
- **Idempotency:** Duplicate `matchId` uploads return `201` with `"duplicate": true` without double-counting stats.
- **10-Match History Pruning:** Stores full ball-by-ball records for the latest 10 matches per player while keeping lightweight score entries for accurate all-time and weekly leaderboards.
- **Safety Middleware:** In-memory rolling 60-second rate limiting (per IP and hashed token), request body size cap, and structured JSON logging without tokens or IPs.

## Quick Start (Windows / Git Bash)

```bash
cd backend
python -m venv .venv
source .venv/Scripts/activate   # PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload