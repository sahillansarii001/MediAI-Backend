# MediAI Backend

Express 5 API server handling authentication, doctor verification, appointments, consultation chats, Socket.IO signaling, AI symptom checking, prescription OCR, face-scan identification, pharmacy stock/orders, and emergency dispatch.

## Stack

- Node.js (ES modules) and Express 5
- MongoDB with Mongoose 9
- Socket.IO for chat rooms, emergency alerts, and WebRTC signaling
- OpenAI SDK targeting Google Gemini (`gemini-3.5-flash-lite`) or Groq (`qwen/qwen3.8-27b`, fallback `allam-2-7b`)
- Tesseract.js and Sharp for prescription OCR preprocessing
- `@vladmandic/face-api`, `@tensorflow/tfjs`, and `canvas` for 128-d face embeddings
- Cloudinary for avatars, documents, and symptom images
- JWT (`jsonwebtoken`) and `bcryptjs` for auth; Resend (`resend`) for email and OTP delivery (logs mock output in dev/test or skips in production when `RESEND_API_KEY` is unset)

## Structure

```text
MediAi_Backend/
  config/         Database, Cloudinary, and consultation pricing config
  controllers/    Request handlers per domain
  face-models/    face-api.js pretrained weight files
  jobs/           Background intervals (video call reminders)
  middleware/     JWT auth, role guards, rate limiter, multer upload, error handler
  models/         Mongoose schemas
  routes/         Express routers mounted in server.js
  scripts/        Model download and face-api patch scripts
  services/       Face recognition embedding and similarity matching
  sockets/        Socket.IO room setup and WebRTC signaling handlers
  tests/          Unit tests and local-DB API/Socket.IO tests
  uploads/        Temporary local upload directory
  utils/          AI client, audit logging, distance, encryption, JWT, OTP, email, doctor status
  server.js       Express bootstrap and router registration
```

## Setup

```bash
npm install
cp .env.example .env
# Fill in MONGO_URI, JWT_SECRET, and AI/Cloudinary/Resend values as needed
npm run dev
```

Default port: `5000`. Run tests against local MongoDB (`127.0.0.1:27017/mediai_test`) with:

```bash
npm test
```

## Route Prefixes

| Prefix | Purpose |
|---|---|
| `/api/auth` | Registration, OTP verification, login, token refresh, password recovery, profiles |
| `/api/ai` | Symptom checker, symptom image upload, prescription OCR |
| `/api/appointments` | Booking, listing, rescheduling, approvals, cancellations |
| `/api/doctors` | Public doctor directory, specialization filter, doctor dashboard stats, doctor transactions |
| `/api/chats` | Consultation chat lifecycle, messages, seen status, follow-ups |
| `/api/reports` | Clinical report drafts, edits, approval, retrieval |
| `/api/medicines` | Patient medicine reminders |
| `/api/medicine-stock` | Pharmacy stock inventory |
| `/api/medicine-orders` | Patient medicine orders and status updates |
| `/api/emergency` | Guest/patient SOS alerts and face-scan identification |
| `/api/ambulances` | Ambulance fleet CRUD |
| `/api/admin` | Hospital admin operations (users, doctors, appointments, reports, emergencies, transactions, audit logs) |
| `/api/super-admin` | Platform governance, hospital/doctor verification, emergency control, analytics, settings |
| `/api/notifications` | In-app notifications |
| `/api/support-tickets` | Support ticket submission and responses |
| `/api/patient/vitals` | Patient vitals recording and history |
| `/api/patient/activity` | Weekly patient activity summary |
| `/api/payment` | Simulated checkout, webhooks, consultation access payments |
| `/api/uploads` | Authenticated media upload for patient records (Cloudinary, local fallback) |
