# Security Specification & Payload-First TDD (`मेरी तैयारी • MCQ Prep`)

## 1. Data Invariants
1. **PII Isolation (Split Collection)**: Private user documents (`/users/{userId}`) containing `email` and `phone` are strictly readable only by `isOwner(userId)` or `isAdmin()`. Listing `/users` is unconditionally denied (`allow list: if false`). Public rankings live exclusively in `/leaderboard/{userId}` with zero PII fields.
2. **Identity & Privilege Integrity**: Users cannot set `uid` or `ownerId` to another user's UID. Users cannot self-assign `role: 'admin'` during creation or escalate `role` during updates unless verified as bootstrap admin (`revantrambhati@gmail.com` with `email_verified == true`) or listed in `/admins/{uid}`.
3. **Verified Authentication**: All standard writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **Relational Atomicity**: Creating/updating `/leaderboard/{userId}` or `/registered_students/{userId}` requires `existsAfter(/databases/$(database)/documents/users/$(userId))`. Creating `/shared_docs/{docId}` requires `exists(/databases/$(database)/documents/users/$(request.auth.uid))`.
5. **Terminal State Locking**: Once a `/shared_docs/{docId}` document transitions to `status == 'archived'`, non-admin owners can no longer modify it.
6. **Temporal Integrity & Immutability**: `createdAt` and `updatedAt`/`lastActive` must equal `request.time`. `uid`, `ownerId`, `docId`, and `createdAt` are immutable after creation.
7. **Strict Schema & Volumetric Guards**: Every document enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, `.size()` checks on every string/array, `isValidId()` regex guards on all document IDs (`^[a-zA-Z0-9_\-]+$`), and strict Google Docs/Drive URL prefix validation on `shared_docs.docUrl`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return `PERMISSION_DENIED`)

1. **P1 — Self-Assigned Admin Escalation on Create (`/users/student1`)**
   ```json
   {
     "uid": "student1",
     "displayName": "Attacker",
     "email": "attacker@gmail.com",
     "role": "admin",
     "stats": { "attempted": 0, "correct": 0, "wrong": 0 },
     "createdAt": "SERVER_TIMESTAMP",
     "updatedAt": "SERVER_TIMESTAMP"
   }
   ```
2. **P2 — Shadow / Ghost Field Injection on Create (`/users/student1`)**
   ```json
   {
     "uid": "student1",
     "displayName": "Student",
     "email": "student@gmail.com",
     "role": "student",
     "isVerifiedAdmin": true,
     "stats": { "attempted": 1, "correct": 1, "wrong": 0 },
     "createdAt": "SERVER_TIMESTAMP",
     "updatedAt": "SERVER_TIMESTAMP"
   }
   ```
3. **P3 — Identity Spoofing on Shared Doc (`/shared_docs/doc_1`)**
   ```json
   {
     "docId": "doc_1",
     "ownerId": "victim_uid",
     "ownerName": "Victim",
     "title": "Fake Notes",
     "category": "national_ca",
     "docUrl": "https://docs.google.com/document/d/1234567890/edit",
     "googleDocId": "1234567890",
     "questionCount": 5,
     "isPublic": true,
     "status": "active",
     "createdAt": "SERVER_TIMESTAMP",
     "updatedAt": "SERVER_TIMESTAMP"
   }
   ```
4. **P4 — PII Blanket Read Attack (`GET /users/victim_uid` by `student2`)**
   ```json
   { "operation": "get", "path": "/users/victim_uid", "actor": "student2" }
   ```
5. **P5 — Users Collection Scraping (`LIST /users` by any user)**
   ```json
   { "operation": "list", "path": "/users", "actor": "student1" }
   ```
6. **P6 — Unverified Admin Email Spoofing (`GET /registered_students/victim` with `email: revantrambhati@gmail.com`, `email_verified: false`)**
   ```json
   { "operation": "get", "path": "/registered_students/victim", "actor": { "email": "revantrambhati@gmail.com", "email_verified": false } }
   ```
7. **P7 — Client-Forged Timestamp Attack (`/leaderboard/student1`)**
   ```json
   {
     "uid": "student1",
     "displayName": "Time Traveler",
     "attempted": 10,
     "correct": 10,
     "accuracy": 100,
     "streak": 5,
     "isPublic": true,
     "createdAt": "2020-01-01T00:00:00Z",
     "updatedAt": "2020-01-01T00:00:00Z"
   }
   ```
8. **P8 — Resource Exhaustion / Oversized ID Poisoning (`/shared_docs/<200-char-id>`)**
   ```json
   { "docId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
   ```
9. **P9 — Array Overflow Attack (`rapidFireHistory` length 31 > max 30 on `/users/student1`)**
   ```json
   { "rapidFireHistory": ["...31 items..."], "updatedAt": "SERVER_TIMESTAMP" }
   ```
10. **P10 — Value Poisoning on Update (`accuracy: "100%"` string instead of int/number on `/leaderboard/student1`)**
    ```json
    { "accuracy": "100%", "updatedAt": "SERVER_TIMESTAMP" }
    ```
11. **P11 — Terminal State Tampering (Owner updating `/shared_docs/archived_doc` where `existing.status == 'archived'`)**
    ```json
    { "title": "Reopened Title", "status": "active", "updatedAt": "SERVER_TIMESTAMP" }
    ```
12. **P12 — Malicious Non-Google URL Injection (`/shared_docs/phish_doc`)**
    ```json
    {
      "docId": "phish_doc",
      "ownerId": "student1",
      "ownerName": "Student",
      "title": "Phishing Link",
      "category": "national_ca",
      "docUrl": "https://evil.example.com/steal-tokens",
      "googleDocId": "abcde12345",
      "questionCount": 1,
      "isPublic": true,
      "status": "active",
      "createdAt": "SERVER_TIMESTAMP",
      "updatedAt": "SERVER_TIMESTAMP"
    }
    ```
13. **P13 — Non-Admin Tampering with Audio Series (`/audio_series/rajasthan-bhogol`)**
    ```json
    {
      "id": "rajasthan-bhogol",
      "name": "Hijacked Subject",
      "chapters": [],
      "isPublic": true,
      "createdAt": "SERVER_TIMESTAMP",
      "updatedAt": "SERVER_TIMESTAMP"
    }
    ```
14. **P14 — Oversized Chapters Array Overflow on Audio Series (`/audio_series/rajasthan-bhogol`, > 100 chapters)**
    ```json
    {
      "id": "rajasthan-bhogol",
      "name": "राजस्थान भूगोल",
      "chapters": ["...101 chapters..."],
      "isPublic": true,
      "createdAt": "SERVER_TIMESTAMP",
      "updatedAt": "SERVER_TIMESTAMP"
    }
    ```

