# CivicPulse 2.0 Deployment Guide

## 1. Database Setup (Managed MySQL 8.0)

Create a UTF-8 MB4 database and dedicated user:

```sql
CREATE DATABASE civicpulse_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'civicpulse_user'@'%' IDENTIFIED BY '<STRONG_PASSWORD>';
GRANT ALL PRIVILEGES ON civicpulse_db.* TO 'civicpulse_user'@'%';
FLUSH PRIVILEGES;
```

## 2. Backend Deployment (Render / Python WSGI Host)

1. Root Directory: `backend`
2. Build Command:
   ```bash
   pip install -r requirements.txt && python manage.py collectstatic --noinput && python manage.py migrate
   ```
3. Start Command:
   ```bash
   gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 3
   ```
4. Required Environment Variables:
   - `DJANGO_SETTINGS_MODULE=config.settings.prod`
   - `SECRET_KEY=<strong-random-50-char-secret>`
   - `DEBUG=False`
   - `ALLOWED_HOSTS=your-backend.onrender.com`
   - `DB_NAME=civicpulse_db`
   - `DB_USER=civicpulse_user`
   - `DB_PASSWORD=<STRONG_PASSWORD>`
   - `DB_HOST=<mysql-host>`
   - `DB_PORT=3306`
   - `CORS_ALLOWED_ORIGINS=https://your-frontend.vercel.app`
   - `GEMINI_API_KEY=<optional-gemini-api-key>`
5. Scheduled SLA Escalation Cron Job (every 30–60 minutes):
   ```bash
   python manage.py check_sla
   ```
6. Health Check URL: `GET /api/health/` (returns `{"status": "ok", "database": "connected"}`).

## 3. Frontend Deployment (Vercel)

1. Root Directory: `frontend`
2. Build Command: `npm run build`
3. Output Directory: `dist`
4. Environment Variables:
   - `VITE_API_BASE_URL=https://your-backend.onrender.com/api`
   - `VITE_MEDIA_BASE_URL=https://your-backend.onrender.com`
5. `frontend/vercel.json` is preconfigured for client-side React Router SPA rewrites.
