# MediAi_Backend — AGENTS.md

Update only the sections and file entries affected by a change. Do not rewrite this entire file.

## 1. What is the project?

Backend REST API and real-time server for MediAI, connecting patients, doctors, hospital admins, and super admins.

## 2. Which stacks are used?

- Runtime: Node.js 22 (ES modules)
- HTTP framework: Express 5
- Database: MongoDB with Mongoose 9 (Atlas in `.env`; local `127.0.0.1:27017/mediai_test` for API tests)
- Real-time: Socket.IO 4
- AI: `openai` SDK pointing at Google Gemini (`gemini-3.5-flash-lite`, fallback `gemini-3.8-flash`) or Groq (`qwen/qwen3.8-27b`, fallback `allam-2-7b`)
- OCR and imaging: Tesseract.js (`eng.traineddata`), Sharp
- Face recognition: `@vladmandic/face-api`, `@tensorflow/tfjs`, `canvas`
- Media storage: Cloudinary, Multer (`uploads/` temp buffer)
- Auth and crypto: `jsonwebtoken`, `bcryptjs`, Node `crypto` (AES-256-CBC)
- Email: Nodemailer with Google OAuth2 via `googleapis` (logs to console when OAuth env vars are absent)
- Testing: Node built-in `node --test`, `socket.io-client`
- Dev runner: `nodemon`

## 3. What is decided?

- Keep mounted Express API prefixes unchanged (`/api/medicines`, `/api/chats`, `/api/ai`, etc.) so frontend requests and tests remain stable.
- Keep `medicineReminder` naming for `/api/medicines` files because that domain stores reminders, not pharmacy stock.
- Extract Socket.IO signaling into `sockets/socketServer.js` and the 30-second reminder timer into `jobs/videoCallReminderJob.js` so `server.js` stays focused on bootstrap and routing.
- Ignore `tests/*`, `uploads/*`, `*.md`, and `face-models/*` in `nodemon.json` so test runs and uploads do not restart port `5000`.
- Store 128-d face embeddings AES-256-CBC encrypted (`select: false`) in MongoDB.
- Use `otp.js` and `doctorStatus.js` instead of generic `*Helper` names; use `prescriptionOcr.controller.js` and `download-face-models.js` for consistent casing.
- Use `face-models/` for `face-api.js` weights instead of `models_ai/`.

## 4. What has been made?

- Role-based auth for patient, doctor, hospital admin, and super admin (OTP verification, JWT 15m access + 30d refresh, password reset/change, profile/avatar/emergency profile).
- Doctor directory with specialization normalization, computed status (`available | busy | break`), and dashboard stats.
- Appointment booking, availability/break validation, reschedule state machine, approval, payment webhook, cancellation, and deletion.
- Consultation chat lifecycle, typing indicators, seen status, follow-up messages, AI draft report on end, and WebRTC signaling via Socket.IO.
- Clinical reports (draft, edit, approve/send, fetch by chat).
- AI symptom checker with image upload and prescription OCR (Tesseract first, Vision AI fallback).
- Medicine reminders, pharmacy stock CRUD/adjustments, and medicine orders with discount math and refund on delete.
- Guest and patient SOS dispatch with Haversine nearest-doctor lookup, rate limiting, and encrypted face-scan identification with audit logging.
- Ambulance fleet CRUD, support tickets, health vitals, weekly patient activity, in-app notifications, hospital admin management, and super admin governance/analytics/settings.
- Unit and local-DB API/Socket.IO test suites under `tests/`.

## 5. Which file is used for what

### Root files
- `.env`: Local secrets and runtime config (not committed).
- `.env.example`: Template listing required backend environment variables.
- `.gitignore`: Git ignore rules for `node_modules`, `.env`, and temp uploads.
- `AGENTS.md`: This project guide and complete backend file map.
- `README.md`: Setup instructions, stack overview, and route prefix table.
- `eng.traineddata`: English Tesseract OCR language data used by `prescriptionOcr.controller.js`.
- `nodemon.json`: Tells `nodemon` to ignore `tests/`, `uploads/`, markdown files, and `face-models/`.
- `package.json`: Dependencies, ES module config, and `dev`, `start`, `test`, `postinstall` scripts.
- `package-lock.json`: Locked npm dependency tree.
- `server.js`: Express bootstrap, middleware, CORS, router mounts, Socket.IO init, and reminder job startup.

### `config/`
- `config/cloudinary.js`: Configures Cloudinary SDK from env credentials.
- `config/consultationPricing.js`: Static pricing map (`chat: 100`, `voice: 200`, `video: 300`).
- `config/database.js`: Connects Mongoose to `MONGO_URI` and exits on failure.

### `controllers/`
- `controllers/admin.controller.js`: Hospital admin stats, users, doctors, appointments, reports, emergencies, transactions, and audit logs.
- `controllers/ambulance.controller.js`: Ambulance CRUD for admins and super admins.
- `controllers/appointment.controller.js`: Appointment creation, availability/break checks, listing, rescheduling, approval, cancellation, deletion, and doctor patient views.
- `controllers/auth.controller.js`: Registration (patient/doctor/hospital), OTP verify/resend, login, token refresh, `getMe`, password reset/change, profile/avatar/emergency profile, doctor re-verification.
- `controllers/chat.controller.js`: Consultation chat creation/requests, doctor acceptance, messaging, seen flags, follow-ups, delete, and end-consultation draft report.
- `controllers/doctor.controller.js`: Public approved doctor list, specialization normalization, doctor lookup, doctor transactions, and doctor dashboard stats.
- `controllers/emergency.controller.js`: Guest and patient SOS creation, nearest-doctor lookup, listing, and status updates.
- `controllers/emergencyScan.controller.js`: Emergency face scan matching, role-tiered responses, and `ScanAuditLog` writes.
- `controllers/healthVitals.controller.js`: Record and fetch patient vitals (latest and history).
- `controllers/medicineOrder.controller.js`: Medicine orders, stock validation/deduction, discount pricing, status lifecycle, and delete refunds.
- `controllers/medicineReminder.controller.js`: Patient medicine reminder CRUD and status updates (mounted at `/api/medicines`).
- `controllers/medicineStock.controller.js`: Pharmacy stock CRUD and add/subtract/set adjustments.
- `controllers/notification.controller.js`: List, mark read, mark all read, and delete notifications.
- `controllers/patientActivity.controller.js`: 7-day patient activity aggregation across logs, appointments, reminders, vitals, and reports.
- `controllers/payment.controller.js`: Simulated checkout URL, webhook handling, and consultation tier access payments.
- `controllers/prescriptionOcr.controller.js`: Image preprocessing, Tesseract OCR, and Gemini/Groq Vision fallback parsing prescriptions to JSON.
- `controllers/report.controller.js`: Report draft creation, editing, approval/sending, deletion, and chat-based lookup.
- `controllers/superAdmin.controller.js`: Admin CRUD, hospital/doctor verification, emergency dispatch control, analytics, support ticket listing, and platform settings.
- `controllers/supportTicket.controller.js`: Ticket creation, ownership-checked deletion, admin listing, status updates, and replies.
- `controllers/symptomChecker.controller.js`: Multi-turn AI symptom assessment and triage with Gemini/Groq failover.
- `controllers/upload.controller.js`: Upload handlers (`uploadMedia`, `uploadSymptomImage`) with Cloudinary or local `/uploads` fallback.

### `face-models/`
- `face-models/face_landmark_68_model-shard1`: Binary weights for 68-point facial landmark detection.
- `face-models/face_landmark_68_model-weights_manifest.json`: Weight manifest for landmark model.
- `face-models/face_recognition_model-shard1`: Binary weights shard 1 for 128-d face descriptor extraction.
- `face-models/face_recognition_model-shard2`: Binary weights shard 2 for 128-d face descriptor extraction.
- `face-models/face_recognition_model-weights_manifest.json`: Weight manifest for face recognition model.
- `face-models/ssd_mobilenetv1_model-shard1`: Binary weights shard 1 for SSD MobileNet v1 face detector.
- `face-models/ssd_mobilenetv1_model-shard2`: Binary weights shard 2 for SSD MobileNet v1 face detector.
- `face-models/ssd_mobilenetv1_model-weights_manifest.json`: Weight manifest for SSD MobileNet v1 detector.
- `face-models/tiny_face_detector_model.bin`: Binary weights for Tiny Face Detector.
- `face-models/tiny_face_detector_model-weights_manifest.json`: Weight manifest for Tiny Face Detector.

### `jobs/`
- `jobs/videoCallReminderJob.js`: 30-second interval checking upcoming video consultations and sending DB + socket reminders.

### `middleware/`
- `middleware/auth.middleware.js`: Verifies JWT bearer token and attaches `req.user` / `req.doctor`.
- `middleware/error.middleware.js`: Express JSON error formatter.
- `middleware/rateLimiter.middleware.js`: Guest SOS limiter, login lockout helpers, and route rate limiters for OTP/reset endpoints.
- `middleware/role.middleware.js`: `authorize(...roles)` RBAC middleware.
- `middleware/upload.middleware.js`: Multer disk upload config writing to `uploads/`.

### `models/`
- `models/Ambulance.js`: Ambulance fleet schema (plate, driver, status, location).
- `models/Appointment.js`: Appointment schema, schedule, payment status, and reschedule state.
- `models/AuditLog.js`: Actor/action/target audit trail schema.
- `models/Chat.js`: Consultation chat schema, messages, seen flags, features, and call times.
- `models/Doctor.js`: Doctor profile, credentials, verification status, break schedule, and online status.
- `models/EmergencyCase.js`: Guest and patient SOS case schema with location and dispatch status.
- `models/HealthVitals.js`: Patient vitals record schema.
- `models/MedicineOrder.js`: Pharmacy order line items, discount totals, payment, and delivery status.
- `models/MedicineReminder.js`: Patient medication reminder schema.
- `models/MedicineStock.js`: Pharmacy inventory item schema.
- `models/Notification.js`: User/doctor notification schema with required route field.
- `models/Report.js`: Clinical report schema linked to patient, doctor, and chat.
- `models/ScanAuditLog.js`: Audit record for face-scan requests and match levels.
- `models/SupportTicket.js`: Support ticket schema with `createdBy`, status, and admin replies.
- `models/Transaction.js`: Payment transaction ledger schema.
- `models/User.js`: Patient, hospital admin, and super admin schema with bcrypt hashing hook and encrypted face embedding field.

### `routes/`
- `routes/admin.routes.js`: `/api/admin/*` endpoints.
- `routes/ai.routes.js`: `/api/ai/*` endpoints (`symptom-check`, `upload-symptom-image`, `prescription-ocr`).
- `routes/ambulance.routes.js`: `/api/ambulances/*` endpoints.
- `routes/appointment.routes.js`: `/api/appointments/*` endpoints.
- `routes/auth.routes.js`: `/api/auth/*` endpoints.
- `routes/chat.routes.js`: `/api/chats/*` endpoints.
- `routes/doctor.routes.js`: `/api/doctors/*` endpoints.
- `routes/emergency.routes.js`: `/api/emergency/*` endpoints.
- `routes/healthVitals.routes.js`: `/api/patient/vitals/*` endpoints.
- `routes/medicineOrder.routes.js`: `/api/medicine-orders/*` endpoints.
- `routes/medicineReminder.routes.js`: `/api/medicines/*` endpoints.
- `routes/medicineStock.routes.js`: `/api/medicine-stock/*` endpoints.
- `routes/notification.routes.js`: `/api/notifications/*` endpoints.
- `routes/patientActivity.routes.js`: `/api/patient/activity/*` endpoints.
- `routes/payment.routes.js`: `/api/payment/*` endpoints.
- `routes/report.routes.js`: `/api/reports/*` endpoints.
- `routes/superAdmin.routes.js`: `/api/super-admin/*` endpoints.
- `routes/supportTicket.routes.js`: `/api/support-tickets/*` endpoints.
- `routes/upload.routes.js`: Authenticated `POST /api/uploads` endpoint for patient record media.

### `scripts/`
- `scripts/download-face-models.js`: Downloads pretrained `face-api.js` weights into `face-models/`.
- `scripts/patch-face-api.js`: Postinstall patch switching `@vladmandic/face-api` Node bundle from `tfjs-node` to pure `@tensorflow/tfjs`.

### `services/`
- `services/faceRecognition.service.js`: Loads `face-models/`, extracts 128-d embeddings, and calculates cosine similarity.

### `sockets/`
- `sockets/socketServer.js`: Socket.IO initialization with JWT auth, role/ownership-checked room joins and signaling targets, WebRTC signaling, typing indicators, and personal-room call routing.

### `tests/`
- `tests/api.test.js`: End-to-end API, MongoDB (`mediai_test`), and Socket.IO test suite.
- `tests/unit.test.js`: Unit tests for distance, OTP, encryption, JWT, pricing, AI routing, cosine similarity, email mock, and doctor status.

### `utils/`
- `utils/aiClient.js`: Selects Google Gemini or Groq client/model via OpenAI-compatible SDK.
- `utils/auditLogger.js`: Writes audit log entries without failing the calling request.
- `utils/calculateDistance.js`: Haversine distance in kilometers.
- `utils/doctorStatus.js`: Computes `available`, `busy`, or `break` from active chats and break schedules.
- `utils/encryption.js`: AES-256-CBC encrypt/decrypt helpers for sensitive strings.
- `utils/generateToken.js`: Signs 15m access JWTs and 30d refresh JWTs.
- `utils/otp.js`: Generates 6-digit OTP strings and 10-minute expiry timestamps.
- `utils/sendEmail.js`: Sends email via Gmail OAuth2 or logs mock output when OAuth env is unset.

## 6. Which features are used?

JWT/OTP auth, RBAC, Gemini/Groq symptom triage, Tesseract + Vision AI prescription OCR, Cloudinary uploads, AES-256-CBC encrypted face-scan embeddings, Haversine nearest-doctor lookup, rate-limited guest SOS, Socket.IO rooms/typing/WebRTC signaling, scheduled video-call reminders, pharmacy stock/order/refund flow, audit logging, simulated checkout/webhooks.

## 7. What is the use of that feature?

- **JWT/OTP auth & RBAC**: Verifies email/license identity and restricts endpoints per role.
- **Gemini/Groq triage with failover**: Runs structured symptom questioning even if one provider fails.
- **Tesseract + Vision OCR**: Parses printed prescriptions cheaply first and falls back to Vision AI for messy handwriting.
- **Encrypted face embeddings**: Matches unconscious patients to emergency contacts/profiles without exposing plaintext vectors.
- **Haversine + guest SOS rate limit**: Routes emergencies to nearby doctors while limiting abusive duplicate triggers.
- **Socket.IO signaling & reminder job**: Enables live chat, typing state, WebRTC call setup, and pre-call alerts.
- **Pharmacy & audit logs**: Tracks inventory deduction/refunds and records security-relevant actions.
