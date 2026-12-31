# SMART CAMPUS MANAGEMENT SYSTEM
### Integrated Academic and Administrative Automation Platform

**Institution:** Rathinam Institute of Technology, Athipalayam, Coimbatore (`RIT`)  
**Project Type:** Final-Year Engineering Project — **Review 1 Baseline**  
**Architecture:** Full-Stack Client–Server Web Application (REST API + Real-Time WebSockets + Relational Database)  
**Database Engine:** SQLite (`better-sqlite3`, WAL mode, 56 normalized tables)  
**Authentication & Access Control:** Session-based RBAC across 11 distinct campus roles  

---

## 1. Abstract

The **Smart Campus Management System (SCMS)** is an integrated, database-driven university Enterprise Resource Planning (ERP) web application designed to automate academic, administrative, safety, and campus-service workflows on a single unified platform. Higher-education institutions commonly rely on disconnected spreadsheets, paper registers, manual signature chains, and isolated departmental software, resulting in proxy attendance, timetable scheduling clashes, double-booked classrooms, slow certificate issuance, unreported anti-ragging/grievance incidents, and poor real-time visibility for management.

SCMS addresses these challenges through a cohesive full-stack architecture built using **HTML5, CSS3, Vanilla JavaScript, Bootstrap 5, Chart.js, Leaflet, and `html5-qrcode`** on the frontend; **Node.js, Express.js, and Socket.IO** on the backend; and **SQLite (`better-sqlite3`)** for persistent relational storage with foreign keys, constraints, transactions, and indexing. All **23 modules** operate directly against live database records and enforce strict server-side Role-Based Access Control (RBAC) across **11 roles**.

Key innovations include a **two-factor faculty-controlled Dynamic QR + Classroom PIN Smart Attendance** engine where only faculty approval marks a student present, a **constraint-based automated timetable scheduler**, **real-time classroom occupancy monitoring** separating timetable/live-session state from optional ESP32 hardware sensors, a **smart classroom allocation & ranking algorithm**, **privacy-by-design Anonymous Grievance & Anti-Ragging reporting** storing zero submitter identity, a **Daily Campus News PDF distribution hub** with inline viewing and engagement tracking, and a **two-stage HOD → Principal Certificate & On-Duty (OD) automation pipeline** that unlocks QR-verifiable PDF certificates and automatically synchronizes approved OD days into Attendance Management.

---

## 2. Problem Statement & Existing System Limitations

Traditional college administration faces several operational, security, and transparency bottlenecks:

1. **Proxy & Manual Attendance:** Paper attendance sheets and static QR codes are easily shared remotely, consuming lecture time and enabling fraudulent attendance marking.
2. **Scheduling Conflicts:** Manual timetable preparation frequently creates overlapping faculty, section, or classroom allocations and fails to balance faculty workload or laboratory requirements.
3. **Zero Live Space Visibility:** Management and coordinators cannot see which classrooms or labs are actually occupied, booked, upcoming, or under maintenance in real time.
4. **Slow Paper-Based Certificates & OD Tracking:** Bonafide, Conduct, and On-Duty (OD) approvals rely on physical paper routing between HOD and Principal offices, followed by manual attendance corrections—often causing errors or lost proofs.
5. **Fear of Retaliation in Grievance/Anti-Ragging Reporting:** Standard complaint forms expose student identity to faculty or department staff, discouraging victims from reporting ragging, harassment, or safety issues.
6. **Fragmented Campus Communication:** Daily circulars, exam updates, placement notices, and event bulletins get buried in informal chat groups without centralized PDF archiving or view/download analytics.
7. **Siloed Administrative Services:** Transport, examinations, placements, laboratories, library, visitors, and digital IDs are handled in separate tools with no shared authentication, audit logging, or executive analytics.

---

## 3. Proposed System

The proposed **Smart Campus Management System** consolidates every academic, administrative, safety, and student-service workflow into one responsive, theme-aware (light/dark) web application with:

- **Single Unified Database (56 relational tables)** eliminating data silos and maintaining referential integrity.
- **Strict Server-Side RBAC (11 roles)** with role-tailored sidebar navigation, route protection, API authorization middleware, and protected file downloads.
- **Real-Time Event Synchronization (Socket.IO)** for live QR attendance requests, classroom monitoring status boards, live bus GPS updates, daily news publication alerts, and in-app notifications.
- **Automated Workflows & Algorithms** replacing repetitive manual checks (constraint-based timetabling, ranked room recommendation, automatic exam seating, exact rule-based skill gap analysis, overdue library fines, and automatic OD attendance marking).
- **Cryptographic Security & Privacy-by-Design** using HMAC-SHA256 hashed rotating QR tokens, hashed PINs, `bcrypt` password hashing, `helmet` security headers, rate limiting, SQLite-backed HTTP-only sessions, audit trails, and zero-identity grievance storage.
- **Zero-CDN Offline-Friendly Frontend** serving Bootstrap 5, Bootstrap Icons, Chart.js, Leaflet, and `html5-qrcode` locally from `node_modules`.

---

## 4. Project Objectives

1. Replace paper and spreadsheet workflows with a fully connected, persistent, database-backed university ERP.
2. Eliminate proxy attendance through rotating cryptographic QR codes, classroom verification PINs, server-side enrollment checks, and mandatory faculty approval.
3. Automate conflict-free timetable generation, classroom ranking, examination hall seating, and On-Duty (OD) attendance updates.
4. Provide real-time operational visibility into live classroom occupancy, campus transit (Leaflet map), and incoming attendance/grievance alerts via Socket.IO.
5. Safeguard student well-being via a truly anonymous Anti-Ragging & Grievance Box restricted solely to the Principal and Anti-Ragging Committee.
6. Streamline official communication through PDF-based Daily Campus News bulletins and QR-verifiable Bonafide/Conduct/OD PDF certificates.
7. Maintain strong cybersecurity standards: server-side validation, RBAC enforcement, protected uploads, password hashing, audit logging, and transparent test modes for external integrations (SMTP, GPS, ESP32).

---

## 5. Key Novelty & Differentiating Innovations

| # | Innovation | Why It Stands Out |
|---|---|---|
| 1 | **Faculty-Controlled Rotating QR + PIN Attendance** | Unlike typical QR attendance apps that mark students *present* immediately on scan, SCMS stores only HMAC-hashed rotating tokens (default 30s expiry), requires a 6-digit classroom PIN for live-list fallback, checks subject enrollment and duplicates server-side, and **creates only a `pending` request**. Only explicit faculty approval creates a `present` record. |
| 2 | **Privacy-by-Design Anonymous Grievance & Anti-Ragging Box** | The `anonymous_grievances` table intentionally omits `user_id`, `student_id`, email, and IP columns. Public submission works even while logged out, issues a Ticket Code + hashed 6-digit Tracking PIN, hides internal committee notes from public tracking, blocks direct `/uploads/grievances` access (`403`), and restricts inbox/evidence strictly to Principal, Super Admin, and Anti-Ragging Committee (Faculty/HOD/Students receive `403`). |
| 3 | **Two-Stage Certificate & Auto-OD Attendance Engine** | Enforces strict server-side sequencing (**Student → HOD Approval → Principal Approval**). PDFs remain cryptographically locked (`403`) until **both** approvals finish. Approved **On-Duty (OD)** requests automatically flip matching past/current sessions to `od` **and** hook live session closure so future classes on approved OD dates mark `od` instead of `absent`. Every PDF includes both approval timestamps and a server-verifiable QR code. |
| 4 | **Dual-Source Live Classroom Occupancy Monitoring** | Tracks timetable-scheduled and live-session-derived occupancy separately from optional **ESP32 physical sensor occupancy** (`POST /api/monitoring/sensor/heartbeat` secured via `X-Sensor-API-Key`), broadcasting live status transitions over Socket.IO. |
| 5 | **Constraint-Based Timetable & Ranked Room Allocation** | Auto-generates conflict-free schedules respecting faculty availability, max weekly workload, lab requirements, room capacity, and break slots—plus explains scheduling conflicts clearly. The classroom recommender scores and ranks rooms by availability, tight capacity fit, department preference, and required equipment. |
| 6 | **Centralized Daily Campus News PDF Hub** | Dedicated `news_incharge` role uploads daily PDF bulletins; all campus roles browse, search, **view PDFs inline** inside the app (with CSP-compliant `frame-src`), and download them, with real-time Socket.IO alerts and persisted view/download analytics. |
| 7 | **Honest External Integration Interfaces** | SMTP (Nodemailer), Bus GPS tracking, and ESP32 sensors ship with production REST interfaces alongside clearly labeled **Test / Simulation Modes** (`email_logs` DB log, `SIMULATED GPS` badge, simulated sensor toggle) rather than faking live external hardware. |
| 8 | **Simple, Unified Login & Super Admin Security Controls** | Faculty (`F1001`–`F1012`), Students (`S1001`–`S1040`), and staff log in via simple ID, Employee ID, Register Number, numeric User ID, username, or email. Password resets **strictly require Super Admin approval** (direct reset returns `403`). Super Admin can also toggle login-page **Demo Access** ON/OFF and hide/disable **password auto-fill** (`GET /api/auth/public-config`) so no passwords are exposed over the API or DOM. |
| 9 | **Hierarchical Governance & Separation of Duties** | Cleanly models real university authority: **Super Admin** controls system configuration, department creation, password reset approvals, and demo-access security; **Principal** creates/assigns department **HODs**, approves **faculty leaves** (`403` for HODs), and grants final certificate/OD approval; **HODs** handle department operations and stage-1 certificate/OD approvals. |
| 10 | **Portable, Zero-Build, Offline-Ready Architecture** | Requires **no VS Code, no separate SQLite server, no build step, and no external CDN**—all frontend libraries (Bootstrap 5, Icons, Chart.js, Leaflet, `html5-qrcode`) and embedded SQLite (`better-sqlite3`, 56 tables) deploy simply by extracting a ZIP and running `npm install && npm start` on any Windows/Linux/macOS computer with Node.js. |

### 5.1 Novelty Comparison: Existing Campus Systems vs. Proposed SCMS

| Capability | Typical Existing College Systems | Proposed Smart Campus Management System (SCMS) |
|---|---|---|
| **Attendance Verification** | Paper registers or static QR (easily shared remotely; instant present mark) | Rotating HMAC-hashed QR (30s) + 6-digit classroom PIN + enrollment check + **mandatory faculty approval** (`pending` → `present`) |
| **Grievance / Anti-Ragging** | Google Forms or logged-in complaint inbox exposing student identity | **Zero-identity database schema** (no `user_id`/`email`/`IP`) + Ticket Code & hashed PIN tracker + **Principal/Committee-only** inbox & blocked evidence URL |
| **Bonafide / Conduct / OD** | Manual paper signatures + manual attendance updates | Strict **HOD → Principal** digital chain, PDF locked (`403`) until both approve, **QR-verifiable PDF**, and **automatic `OD` attendance sync** for existing & future classes |
| **Classroom Monitoring** | No live view or static timetable PDF | Real-time Socket.IO status board separating **timetable/session occupancy** from **ESP32 physical sensor occupancy** |
| **Timetable & Room Booking** | Manual spreadsheets causing faculty/room clashes | **Constraint-based auto-scheduler** with conflict explanations + **weighted room ranking recommender** with double-booking prevention |
| **Password Resets & Demo Mode** | Unapproved token links or hardcoded exposed credentials | **Super Admin approval queue** (old password stays active until approved) + server-enforced toggles to **hide Demo Access or hide passwords** |
| **Campus Circulars / News** | Scattered WhatsApp/email attachments with no archive | Dedicated **Daily News Incharge** PDF portal with **inline browser viewer**, downloads, Socket.IO alerts, and persisted view/download counts |
| **Deployment & Portability** | Heavy cloud/DB installs requiring DB admins and CDNs | Single-command embedded **SQLite** + **locally bundled libraries**, runs from a ZIP with only Node.js LTS installed |

---

## 6. System Architecture

```mermaid
flowchart TD
    subgraph Client["Frontend SPA (Vanilla JS + Bootstrap 5)"]
        UI["23 Role-Filtered Modules & Login"]
        CHARTS["Chart.js Analytics"]
        MAP["Leaflet Live Bus Map"]
        QRSCAN["html5-qrcode Camera / Image Scanner"]
        PDFVIEW["Inline PDF Viewer Modal"]
    end

    subgraph Server["Backend (Node.js + Express.js + Socket.IO)"]
        SEC["Helmet CSP + Rate Limit + SQLite Sessions"]
        RBAC["Authentication & 11-Role RBAC Middleware"]
        REST["20 Modular REST API Routers"]
        WS["Socket.IO Real-Time Hub"]
        ENGINES["PDFKit / ExcelJS / QRCode / Nodemailer"]
        ALGO["Timetable, Allocation, Auto-OD & Skill-Gap Engines"]
    end

    subgraph Data["Persistence Layer"]
        DB["SQLite (better-sqlite3, WAL, 56 Tables)"]
        FS["Protected Uploads (photos, docs, resumes, news, grievances, cert_proofs)"]
    end

    subgraph Ext["Optional External Integrations"]
        ESP["ESP32 Occupancy Sensors (API Key)"]
        GPS["Vehicle GPS Hardware / Simulated Mode"]
        SMTP["SMTP Server / DB Test Mode"]
    end

    Client <-->|"HTTPS/HTTP Fetch API + Cookies"| SEC
    Client <-->|"WebSockets (Live Updates)"| WS
    SEC --> RBAC --> REST
    REST --> ALGO
    REST --> ENGINES
    REST <--> DB
    REST <--> FS
    REST --> WS
    ESP -->|"X-Sensor-API-Key"| REST
    GPS --> REST
    ENGINES --> SMTP
```

### Key Architectural Highlights
- **Session Store:** Custom `SQLiteSessionStore` (`server/middleware/sessionStore.js`) persists sessions across server restarts.
- **Socket.IO Rooms:** Users join private `user:<id>`, `role:<role_code>`, and live class `session:<id>` rooms for targeted real-time updates without polling.
- **Protected Uploads:** `uploads/grievances` and `uploads/cert_proofs` are explicitly blocked from static serving (`403`) and streamed only via authorized API endpoints.
- **Zero-Build Frontend:** Pure HTML5/CSS3/Vanilla JS modules registered onto the `SCMS` router (`public/js/core.js`, `public/js/app.js`, and 19 page modules in `public/js/pages/`).

---

## 7. Technology Stack

### Frontend
- **HTML5 & CSS3** (custom responsive university ERP design system, CSS variables, light & dark themes, print styles)
- **Vanilla JavaScript (ES6+)** — no React, Angular, or Vue
- **Bootstrap 5** (`^5.3.3`) & **Bootstrap Icons** (`^1.11.3`)
- **Chart.js** (`^4.4.7`) — interactive analytics dashboards
- **Leaflet** (`^1.9.4`) — live route/stop/bus GPS map
- **`html5-qrcode`** (`^2.3.8`) — webcam and image-file QR scanning
- **Fetch API** & **Socket.IO Client**

### Backend
- **Node.js** (`v24.x` tested) & **Express.js** (`^4.21.2`)
- **Socket.IO** (`^4.8.1`) — real-time bidirectional events
- **`better-sqlite3`** (`^12.4.1`) — synchronous high-performance SQLite driver
- **`bcrypt`** (`^6.0.0`) — adaptive password hashing
- **`express-session`** (`^1.18.1`) — HTTP-only session management
- **`express-validator`** (`^7.2.1`) — server-side input validation
- **`helmet`** (`^8.0.0`) — hardened HTTP & CSP headers
- **`express-rate-limit`** (`^7.5.0`) — API & auth abuse protection
- **`multer`** (`^1.4.5-lts.2`) — file type/size-restricted uploads
- **`qrcode`** (`^1.5.4`) — dynamic QR generation
- **`exceljs`** (`^4.4.0`) — Excel import/export generation
- **`pdfkit`** (`^0.16.0`) — official PDF certificates, profiles, reports, hall tickets, ID cards, and demo news bulletins
- **`nodemailer`** (`^6.10.0`) — SMTP email integration with DB-logged Test Mode
- **`dotenv`** (`^16.4.7`) — environment configuration

---

## 8. Complete Feature & Module Breakdown (23 Modules)

| # | Module | Key Capabilities |
|---|---|---|
| 1 | **Authentication & RBAC** | Login via `F1001`/`S1001`/User ID/username/email, `bcrypt`, SQLite sessions, change password, **Super Admin–approved password reset requests** (old password stays active until approved), login history, account activation/deactivation, **Super Admin toggles to hide Demo Access or hide passwords** on login page, role-based redirects. |
| 2 | **Dashboard & Global Search** | Live SQLite-computed KPI cards, role-specific summaries (student attendance/bus/books vs. admin overview), Chart.js graphs, upcoming events, audit feed, and instant global DB search. |
| 3 | **Student Management** | Full CRUD, duplicate validation, pagination, filters, photo upload, achievements/certifications/document records, Excel bulk import & template download, Excel export, and PDF student profile. |
| 4 | **Faculty Management** | Registration, **Principal/Super Admin HOD Creation & Department Assignment**, department & subject allocations, live weekly workload progress bars, faculty attendance, leave request & **Principal-only approval workflow** (`403` for HOD), and publications/achievements. |
| 5 | **Dynamic QR Smart Attendance** | Start live class from form or timetable, rotating cryptographic QR token + 6-digit classroom PIN, camera/image-file/PIN student submission, pending-only queue, individual/bulk approve/reject, Socket.IO live sync, close session finalizing absents (respecting approved ODs), attendance correction workflow, multi-mode reports + Excel/PDF exports. |
| 6 | **Automated Timetable Management** | Department/section/faculty views, subject & section creation, manual conflict-checked slot editing, publish workflow with notifications, and **constraint-based auto-scheduler** with conflict explanations. |
| 7 | **Live Classroom Monitoring** | Real-time status board (`OCCUPIED`, `AVAILABLE`, `UPCOMING`, `BOOKED`, `MAINTENANCE`, `NOT SCHEDULED`), Socket.IO sync with live classes, floor/dept/status/search filters, maintenance toggle, and ESP32 sensor API + Test Mode simulation. |
| 8 | **Automated Classroom Allocation** | Ranked room recommendation engine checking date, time, timetable conflicts, existing bookings, capacity fit, projector, smart board, lab requirements, and department preference. |
| 9 | **Classroom Booking** | Booking requests, overlap & timetable double-booking prevention (`409`), approval/rejection/cancellation workflow, and notifications. |
| 10 | **Event Management** | Create/approve/cancel events, online registration with unique QR pass, QR/manual check-in, participant list, Excel export, feedback collection, and landscape PDF participation certificates. |
| 11 | **Daily Campus News (PDF)** | Dedicated `news_incharge` role uploads PDF bulletins (up to 15 MB) with category/date/summary/pin/archive controls; **all users** can search, filter, **view PDFs inline**, and download PDFs with live Socket.IO alerts and persisted view/download counts. |
| 12 | **Complaint Management** | Auto-coded tickets, categories, priority levels, image/PDF attachments, assignment to staff, status history timeline, escalation, resolution feedback, and notifications. |
| 13 | **Grievance & Anti-Ragging Anonymous Box** | True zero-identity anonymous submission (usable inside portal or from login page), evidence upload, Ticket Code + 6-digit PIN tracking, hidden internal committee notes, protected evidence endpoint, and **strict Principal / Super Admin / Anti-Ragging Committee-only** inbox. |
| 14 | **Bonafide, Conduct & OD Certificate Automation** | Students submit Bonafide, Conduct, Course Completion, TC, or **On-Duty (OD)** requests with proof → strict **HOD → Principal** approval chain → QR-verifiable PDF certificate unlocked only after both approvals → **auto-marks `od` in Attendance Management** for existing & future sessions in the approved OD range + QR verification tab. |
| 15 | **Digital ID Cards** | Student/faculty/staff digital ID with non-sensitive public verification QR code, server-side QR verification, activate/deactivate toggle, print-ready layout, and downloadable PDF ID card. |
| 16 | **College Bus Tracking** | Bus/driver/route/stop CRUD, student bus allocations, **Leaflet** interactive map with route polylines & stop markers, real-time Socket.IO movement, ETA estimation, route deviation alerts (>4 km), maintenance logs, and clearly labeled **SIMULATED GPS** mode. |
| 17 | **Examination Management** | Exam creation, subject scheduling, automatic hall seating & invigilator assignment, marks entry, grade & arrear computation, result publishing with notifications, subject-wise pass/avg analytics, and PDF Hall Tickets. |
| 18 | **Placement Management** | Company registry, job & internship drives, eligibility verification (CGPA/arrears/dept), resume upload, exact **rule-based skill gap analysis**, aptitude/interview/result tracking, and department/company stats. |
| 19 | **Laboratory Management** | Lab registration, equipment inventory with generated QR codes, issue/return/maintenance/damage transactions, service history, and utilization metrics. |
| 20 | **Library Management** | Searchable book catalog, categories, book QR codes, QR/manual issue & return, due date tracking, automatic daily fine calculation, overdue reports, and student borrowing history. |
| 21 | **Visitor Management** | Visitor registration, host notification, approval workflow, QR visitor pass generation & verification, entry/exit timestamp logging, and daily stats. |
| 22 | **Notifications & Reports** | Centralized real-time notification center, role-targeted admin broadcasts, department/exam/attendance/library/complaint summary analytics, and comprehensive multi-sheet Excel + PDF exports. |
| 23 | **System Settings & Audit** | Institution/academic/QR/library/timetable/exam configuration, **Super Admin Login Demo Access & Password Visibility toggles**, **Super Admin Password Reset Approval queue**, **Super Admin department creation**, **Principal/Super Admin HOD assignment**, user activation/deactivation, full audit trail viewer, and SMTP **Test Mode** email log viewer. |

---

## 9. Role-Based Access Control (RBAC) Matrix & Simple Demo Credentials

All **11 roles** are enforced on the **backend middleware** (`server/middleware/auth.js`) and mirrored dynamically in the frontend sidebar.

> **Demo Password for all accounts:** `demo123` *(for local evaluation only — change passwords and `.env` secrets before any production deployment).*

| Role | Role Code | Sample Login ID | Primary Access Scope |
|---|---|---|---|
| **Super Admin** | `super_admin` | `superadmin` | All **23** modules + Add Departments, **Password Reset Approvals**, **Login Demo Access & Password Visibility Toggles**, Library Admin, Grievance Inbox, Daily News Manage |
| **Principal / Management** | `principal` | `principal` | All **23** modules + **Create/Assign HOD**, **Faculty Leave Approval**, Final Certificate/OD Approval, Grievance Inbox, Daily News Manage, Library Admin |
| **Head of Department** | `hod` | `F1001` (CSE), `F1002` (ECE), `F1003` (IT), `F1004` (MECH) | **22** modules (no `settings`) + Timetable Auto-Gen, Bookings Approval, Stage-1 Certificate/OD Approval *(cannot create HOD or approve faculty leaves)* |
| **Faculty** | `faculty` | `F1005`–`F1012` | **22** modules (no `settings`) — Live QR Attendance, Edit Student Profile, Mentoring, Marks, Placements, Labs, Buses, Visitors, Digital ID Verify |
| **Student** | `student` | `S1001`–`S1040` | QR/PIN attendance, timetable, certificates/OD requests, news PDFs, exams, placements, bus, library, events, complaints, grievance submit/track, digital ID |
| **Placement Officer** | `placement_officer` | `placement` | Companies, drives, applications, interviews, placement stats |
| **Transport Administrator** | `transport_admin` | `transport` | Fleet, stops, allocations, live/simulated GPS, maintenance |
| **Examination Administrator** | `exam_admin` | `examadmin` | Exams, scheduling, auto-seating, marks, publishing, hall tickets |
| **Security Personnel** | `security` | `security` | Visitor passes, QR verification, entry/exit logs, ID checks |
| **Anti-Ragging Committee** | `anti_ragging_committee` | `committee` | Exclusive confidential inbox for anonymous grievances & evidence (alongside Principal/Super Admin) |
| **Daily News Incharge** | `news_incharge` | `newsincharge` | Upload, edit, pin, archive, and delete Daily Campus News PDF bulletins |

*(Note: Faculty and students can also log in using their numeric `User ID` or email address; logins are case-insensitive.)*

---

## 10. Database Design Overview (56 Normalized Tables)

Grouped by functional domain inside `server/db/schema.js`:

- **Core, Auth & Auditing (10):** `sessions`, `roles`, `departments`, `users`, `login_history`, `password_reset_tokens`, `password_reset_requests` *(Super Admin approval queue)*, `audit_logs`, `academic_settings`, `email_logs`
- **Academic & People (10):** `faculty`, `sections`, `students`, `student_records`, `faculty_records`, `faculty_attendance`, `faculty_leaves`, `subjects`, `subject_allocations`, `student_enrollments`
- **Timetable, Classrooms & Monitoring (4):** `classrooms`, `time_slots`, `timetables`, `classroom_bookings`
- **Smart Attendance (4):** `attendance_sessions`, `attendance_requests`, `attendance_records`, `attendance_corrections`
- **Events, Complaints & Digital ID (5):** `events`, `event_registrations`, `complaints`, `complaint_history`, `digital_ids`
- **Confidential Safety & Campus News (3):** `anonymous_grievances` *(zero identity columns)*, `grievance_updates`, `daily_news`
- **Certificate & OD Automation (1):** `certificate_requests`
- **Transport / Bus Tracking (5):** `buses`, `bus_stops`, `bus_allocations`, `bus_maintenance_logs`, `bus_location_logs`
- **Examinations (4):** `exams`, `exam_schedules`, `exam_seating`, `exam_results`
- **Placements (3):** `companies`, `placement_drives`, `placement_applications`
- **Laboratories (3):** `laboratories`, `lab_equipment`, `lab_equipment_transactions`
- **Library (2):** `library_books`, `library_transactions`
- **Visitors & Notifications (2):** `visitors`, `notifications`

**Database Best Practices Applied:** `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `CHECK` constraints for status enums, `UNIQUE` composite keys preventing duplicate enrollments/attendance/allocations, targeted indexes for fast filtering, and atomic `db.transaction(...)` blocks for multi-table operations.

---

## 11. Core Algorithms Implemented

1. **Dynamic QR + PIN Smart Attendance Protocol:**
   - Generates `crypto.randomBytes(24)` tokens and `crypto.randomInt` 6-digit PINs.
   - Stores only HMAC-SHA256 digests (`hashToken`) verified with `crypto.timingSafeEqual`.
   - Enforces expiry (`token_expires_at`), session state, subject enrollment/section eligibility, and duplicate checks.
   - Inserts strictly into `attendance_requests` (`pending`); faculty approval atomically upserts `present` into `attendance_records`.
2. **Constraint-Based Timetable Auto-Scheduler (`POST /api/timetable/generate`):**
   - Prioritizes lab subjects and high weekly-hour subjects.
   - Checks section availability, faculty conflicts, faculty max weekly workload, operational status, room capacity, and lab type constraints.
   - Spreads theory classes across working days (max 1/day first pass, fallback second pass) and reports detailed human-readable conflict notices if hours remain unschedulable.
3. **Smart Classroom Allocation Ranker (`POST /api/bookings/recommend`):**
   - Checks date/time overlap against both approved/pending bookings and published timetable slots.
   - Scores rooms starting at 100, penalizing conflicts (`-100`), insufficient capacity (`-40`), missing projector/smart-board/lab (`-25`/`-20`/`-35`), and excessive unused seats (`-min(20, waste/20)`), while rewarding preferred department (`+10`).
4. **Automated Two-Stage OD Attendance Synchronization:**
   - On Principal final approval of an `On-Duty (OD)` request, matches all `attendance_sessions` within `[od_from_date, od_to_date]` for the student's enrollments/section and atomically marks `od` in `attendance_records`.
   - When future live sessions close (`POST /api/attendance/sessions/:id/close`), any unapproved student covered by an `Approved` OD range is marked `od` instead of `absent`.
5. **Rule-Based Placement Skill Gap Analysis (`POST /api/placements/skill-gap`):**
   - Exact normalized token matching (avoiding false positives like `java` matching `javascript`), returning percentage match score, matched skills, and missing skills.
6. **Automatic Exam Seating Arrangement (`POST /api/exams/schedules/:scheduleId/auto-seat`):**
   - Distributes enrolled students across operational halls up to configurable `students_per_hall` (default 30), assigns seat numbers (`S01`, `S02`...) and rotates faculty invigilators round-robin.
7. **Bus ETA & Route Deviation Alerting:**
   - Uses the **Haversine distance formula** to compute distance to destination stop (estimating ETA from speed) and flags route deviations when distance from every stop exceeds `4.0 km`.
8. **Library Overdue Fine Calculation:**
   - Computes elapsed calendar days past `due_date` multiplied by configurable `library_fine_per_day` from `academic_settings`.

---

## 12. Security & Privacy Architecture

- **Password Security:** `bcrypt` adaptive hashing (cost factor 10); never stored or returned in plaintext.
- **Session Security:** SQLite-backed `express-session` with `httpOnly`, `sameSite: 'lax'`, session ID regeneration on login (`req.session.regenerate`), and logout destruction.
- **HTTP Hardening:** `helmet` CSP configured cleanly for local assets, inline PDF viewing (`frame-src 'self' blob:`), OSM map tiles, and WebSockets; `express-rate-limit` on `/api/` and tighter limits on login and anonymous grievance submission.
- **Upload Validation:** Extension allow-lists, size limits (3–15 MB by folder), randomized filenames, and strict route blocking on sensitive folders (`/uploads/grievances`, `/uploads/cert_proofs`).
- **True Anonymity:** Zero identity columns on `anonymous_grievances`; no `userId`/`ip` recorded in `audit_logs` on anonymous submission; internal committee notes filtered out of anonymous tracker responses.
- **Non-Sensitive QR Design:** Digital ID QR codes encode only a public verification code (`SCID-...`), never exposing phone, email, DOB, or address.
- **Audit Logging:** Logs logins, logouts, account changes, attendance sessions/approvals/corrections, timetable publishing, certificate approvals, complaint actions, and settings updates.

---

## 13. Testing & Verification Summary

All tests were executed directly against the live running server (`http://localhost:3000`):

| Test Suite | Scope | Result |
|---|---|---|
| **E2E Smoke Test (`tests/smoke-test.js`)** | Health, static vendor assets, auth/401, RBAC/403, student CRUD/PDF/XLSX, full live QR/PIN attendance lifecycle, monitoring sync, timetable, room ranking, digital ID verify/PDF, buses, exams, skill-gap math, labs, library fines, visitors, reports, settings, notifications | **50 PASSED, 0 FAILED** |
| **Deep Feature & Role Suite** | All 11 core roles login, CSP headers (`script-src-attr`), icon fonts, Leaflet images, timetable 409 conflict detection, classroom 409 double-booking block, event reg/check-in/certificate PDF, complaint history, lab QR issue/return, library QR issue/return, visitor lifecycle, exam hall ticket PDF, Excel/PDF exports, ESP32 API key auth & heartbeat, password reset Test Mode email log | **44 PASSED, 0 FAILED** |
| **Grievance & Daily News Suite** | Anonymous submission, strict `403` blocks for faculty/HOD/student/news_incharge on inbox & `/uploads/grievances`, PIN tracking, hidden internal notes, inline PDF view & download, DB view/download counters, upload RBAC, upload/pin/delete | **31 PASSED, 0 FAILED** |
| **Certificates & OD Suite** | Strict HOD → Principal chain (`400` if Principal tries first), PDF locked (`403`) until both approve, proof protection (`403`), auto-marking **5** real attendance sessions as `od`, QR payload verification, HOD rejection flow | **27 PASSED, 0 FAILED** |
| **Simple ID & Password Checks** | All 11 roles with `demo123` + `F1001`–`F1012` & `S1001`–`S1040` (case-insensitive) | **21 PASSED, 0 FAILED** |
| **HOD Creation & Principal Leave Approval** | HOD blocked from creating HOD (`403`), Principal creates & assigns HOD (`201`/`200`), HOD blocked from approving faculty leaves (`403`), Principal approves leaves (`200`) | **8 PASSED, 0 FAILED** |
| **Password Reset Approval Flow** | Direct `/reset-password` disabled (`403`), Principal/Student blocked from queue (`403`), old password works while pending & after reject, new password works only after Super Admin approval | **14 PASSED, 0 FAILED** |
| **Demo Access & Password Visibility Toggles** | ON/ON, ON/OFF (User IDs only — zero passwords in API), OFF/OFF (hidden), Principal blocked (`403`) | **4 PASSED, 0 FAILED** |
| **Clean Dataset Verification** | 4 departments, 12 faculty/HODs, 40 students, 15 rooms, 3 News PDFs, `CERT-RIT-2026-001`, `GRV-2026-1001`/`1002`, `VIS-2026-101` | **21 PASSED, 0 FAILED** |
| **Frontend Syntax Check** | `node --check` on every JS file in `public/js/` and `public/js/pages/` | **100% PASS** |

*(Note: Live webcam QR scanning, external SMTP delivery, and physical ESP32 hardware heartbeats were not tested with real external hardware/credentials; all integrations expose documented API endpoints and clearly labeled Test/Simulation modes.)*

---

## 14. External Integrations & Test Modes

- **Email (Nodemailer):** Leave `SMTP_HOST` empty in `.env` for **Test Mode** (logs outgoing messages to `email_logs`, viewable in System Settings → Email Logs). Populate SMTP credentials to enable live email delivery.
- **College Bus GPS:** Buses operate in clearly badged **SIMULATED GPS** mode via `POST /api/buses/:id/simulate-step`. Real GPS trackers push coordinates to `POST /api/buses/:id/location` with `is_simulated: false`.
- **ESP32 Classroom Occupancy Sensor:** IoT nodes push physical occupancy updates to `POST /api/monitoring/sensor/heartbeat` with header `X-Sensor-API-Key: <ESP32_SENSOR_API_KEY>` and body `{ "sensor_id": "ESP32-CS101", "occupied": true }`.

---

## 15. Installation & Execution Guide

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (copy and customize .env.example)
cp .env.example .env

# 3. Seed database (also runs automatically on server startup if empty)
npm run seed

# 4. Start the application
npm start

# 5. Open in browser
# http://localhost:3000

# 6. Run automated smoke tests
npm run test:smoke
```

---

## 16. Future Enhancements

1. **Hostel & Mess Management** with QR Out-Pass gate verification.
2. **Fee & Payment Management** with invoice generation, scholarships, PDF receipts, and payment gateway integration.
3. **LMS / Study Materials & Assignments** with unit-wise notes, submissions, and grading.
4. **Faculty Proxy / Substitute Assignment** synced with approved faculty leaves and Live Monitoring.
5. **Parent Portal (Read-Only)** with automated SMS/WhatsApp shortage and bus-delay alerts.
6. **Progressive Web App (PWA)** support for mobile installation and offline timetable/ID viewing.
7. **Bus Driver Mobile GPS View** using browser Geolocation streaming directly to the Leaflet map.
8. **Automated SQLite Backup & Restore** plus **Two-Factor Authentication (TOTP / Email OTP)** for privileged roles.

---

## 17. Conclusion

The **Smart Campus Management System** delivers a complete, secure, extensible, and thoroughly tested university ERP platform covering academic, administrative, real-time monitoring, campus services, confidential student safety, daily news publishing, and automated certificate/OD workflows. By combining strict server-side RBAC, privacy-by-design data modeling, cryptographic QR/PIN attendance verification, and zero-build web technologies, the system demonstrates a practical, production-oriented solution ready for final-year evaluation and future institutional deployment.
