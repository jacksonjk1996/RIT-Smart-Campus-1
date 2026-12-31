# Smart Campus Management System
### Integrated Academic and Administrative Automation Platform
**Institution:** Rathinam Institute of Technology, Athipalayam, Coimbatore (`RIT`)

A complete, database-backed university ERP web application built with **Vanilla HTML5/CSS3/JavaScript + Bootstrap 5**, **Node.js + Express + Socket.IO**, and **SQLite (`better-sqlite3`)**.

## Quick Start

1. **Install dependencies** (already installed if run inside this workspace):
   ```bash
   npm install
   ```
2. **Configure environment**:
   Copy `.env.example` to `.env` and adjust `SESSION_SECRET`, `QR_SECRET`, `DEFAULT_ADMIN_PASSWORD`, and optional SMTP/ESP32 credentials.
3. **Seed database** (optional; server also auto-seeds on startup if empty):
   ```bash
   npm run seed
   ```
4. **Run the server**:
   ```bash
   npm start
   ```
   Open `http://localhost:3000` in your browser.
5. **Run automated E2E & RBAC smoke tests**:
   ```bash
   npm run test:smoke
   ```

## Architecture & Modules

- **Backend**: `server/` (Express REST API, Socket.IO real-time layer, SQLite session store, RBAC middleware, Multer file uploads, ExcelJS exports/imports, PDFKit generators, QRCode generation, Nodemailer integration with Test Mode).
- **Database**: `data/smart_campus.db` (56 relational tables, foreign keys, WAL mode, indexes, transactions, 60 clean seeded users).
- **Frontend**: `public/` (Bootstrap 5, Bootstrap Icons, Chart.js, Leaflet, `html5-qrcode`, all served locally from `node_modules`—no external CDN required; full light & dark themes).
- **All 23 Modules**: Dashboard, Student Management, Faculty Management (with HOD creation & Principal leave approvals), Dynamic QR Attendance, Timetable Management (constraint-based auto-scheduler), Live Classroom Monitoring, Automated Classroom Allocation, Classroom Booking, Event Management, Daily Campus News (PDF), Complaint Management, Grievance & Anti-Ragging Anonymous Box, Bonafide/Conduct/OD Certificate Automation (two-stage HOD → Principal approval + Auto-OD), Digital ID Cards, College Bus Tracking (Leaflet + Simulated GPS Mode), Examination Management, Placement Management (exact rule-based skill gap analysis), Laboratory Management, Library Management, Visitor Management, Notifications, Reports & Analytics, and System Settings (including Super Admin password reset approvals & login demo-access toggles).

## Initial Login & Demo Accounts

> **Important:** Demo records are clearly labeled as demonstration data. Change passwords and `.env` secrets before any real deployment.

| Role | Username / Reg No | Password |
|---|---|---|
| Super Admin (env-configured) | `superadmin` | `demo123` (from `.env`) |
| Principal / Management | `principal` | `demo123` |
| HOD (CSE / ECE / IT / MECH) | `F1001`–`F1004` | `demo123` |
| Faculty | `F1005`–`F1012` | `demo123` |
| Student | `S1001`–`S1040` | `demo123` |
| Placement Officer | `placement` | `demo123` |
| Transport Administrator | `transport` | `demo123` |
| Examination Administrator | `examadmin` | `demo123` |
| Security Personnel | `security` | `demo123` |
| Anti-Ragging Committee | `committee` | `demo123` |
| Daily News Incharge | `newsincharge` | `demo123` |

## External Integrations & Test Modes

- **Email (Nodemailer)**: When `SMTP_HOST` is blank, the system runs in clearly labeled **Test Mode** and stores outgoing emails in the `email_logs` table (visible in System Settings → Email Logs).
- **College Bus GPS Tracking**: Includes a clearly labeled **SIMULATED GPS** mode for development/demo; real GPS devices can post coordinates to `POST /api/buses/:id/location` with `is_simulated: false`.
- **ESP32 Classroom Occupancy Sensor**: Hardware nodes can push heartbeats to `POST /api/monitoring/sensor/heartbeat` with header `X-Sensor-API-Key: <ESP32_SENSOR_API_KEY>` and body `{ "sensor_id": "ESP32-CS101", "occupied": true }`.
