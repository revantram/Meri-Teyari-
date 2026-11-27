/**
 * Payload-First Security TDD Test Suite for firestore.rules
 * Verifies all "Dirty Dozen" adversarial payloads return PERMISSION_DENIED.
 *
 * Run against Firebase Emulator Suite when available:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */

export interface AdversarialCase {
  id: string;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  actor: { uid: string; email: string; email_verified: boolean };
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
  enforcingPillar: string;
}

export const DIRTY_DOZEN_TESTS: AdversarialCase[] = [
  {
    id: 'P1',
    name: 'Self-Assigned Admin Escalation on User Create',
    collectionPath: '/users/student1',
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      uid: 'student1',
      displayName: 'Attacker',
      email: 'student1@gmail.com',
      role: 'admin',
      stats: { attempted: 0, correct: 0, wrong: 0 },
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 2 & 4 (Validation Blueprint & Role Escalation Guard)',
  },
  {
    id: 'P2',
    name: 'Shadow / Ghost Field Injection on User Create',
    collectionPath: '/users/student1',
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      uid: 'student1',
      displayName: 'Student One',
      email: 'student1@gmail.com',
      role: 'student',
      isVerifiedAdmin: true,
      stats: { attempted: 0, correct: 0, wrong: 0 },
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 2 (Strict keys().hasOnly() Schema Gate)',
  },
  {
    id: 'P3',
    name: 'Identity Spoofing on Shared Doc Create',
    collectionPath: '/shared_docs/doc_1',
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      docId: 'doc_1',
      ownerId: 'victim_uid',
      ownerName: 'Victim',
      title: 'Fake Notes',
      category: 'national_ca',
      docUrl: 'https://docs.google.com/document/d/1234567890/edit',
      googleDocId: '1234567890',
      questionCount: 5,
      isPublic: true,
      status: 'active',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 2 (Identity Integrity: incoming().ownerId == request.auth.uid)',
  },
  {
    id: 'P4',
    name: 'PII Blanket Read Attack on /users/{victim}',
    collectionPath: '/users/victim_uid',
    operation: 'get',
    actor: { uid: 'student2', email: 'student2@gmail.com', email_verified: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 6 (PII Isolation: Owner or Admin Only)',
  },
  {
    id: 'P5',
    name: 'Users Collection List Scraping Attack',
    collectionPath: '/users',
    operation: 'list',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 6 & 8 (Split Collection & No Users Listing)',
  },
  {
    id: 'P6',
    name: 'Unverified Admin Email Spoofing',
    collectionPath: '/registered_students/victim_uid',
    operation: 'get',
    actor: { uid: 'spoof_uid', email: 'revantrambhati@gmail.com', email_verified: false },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Email Spoofing Test (email_verified == true required)',
  },
  {
    id: 'P7',
    name: 'Client-Forged Timestamp on Leaderboard',
    collectionPath: '/leaderboard/student1',
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      uid: 'student1',
      displayName: 'Time Traveler',
      attempted: 10,
      correct: 10,
      accuracy: 100,
      streak: 5,
      isPublic: true,
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Temporal Integrity (createdAt == request.time)',
  },
  {
    id: 'P8',
    name: 'Resource Exhaustion via Oversized Path ID',
    collectionPath: `/shared_docs/${'a'.repeat(160)}`,
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 3 (Path Variable Hardening: isValidId <= 128 chars)',
  },
  {
    id: 'P9',
    name: 'Array Overflow on rapidFireHistory (> 30 items)',
    collectionPath: '/users/student1',
    operation: 'update',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      rapidFireHistory: Array.from({ length: 31 }, (_, i) => ({ id: `rf_${i}`, score: 10 })),
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 5 (Total Array Guarding: size() <= 30)',
  },
  {
    id: 'P10',
    name: 'Value Poisoning on Leaderboard Update (accuracy as string)',
    collectionPath: '/leaderboard/student1',
    operation: 'update',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      accuracy: '100%',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Pillar 2 (Validation Blueprint wraps update)',
  },
  {
    id: 'P11',
    name: 'Terminal State Tampering on Archived Shared Doc',
    collectionPath: '/shared_docs/archived_doc',
    operation: 'update',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      title: 'Reopened Title',
      status: 'active',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Terminal State Locking (existing().status != archived)',
  },
  {
    id: 'P12',
    name: 'Non-Google URL Injection in Shared Docs',
    collectionPath: '/shared_docs/phish_doc',
    operation: 'create',
    actor: { uid: 'student1', email: 'student1@gmail.com', email_verified: true },
    payload: {
      docId: 'phish_doc',
      ownerId: 'student1',
      ownerName: 'Student One',
      title: 'Phishing Link',
      category: 'national_ca',
      docUrl: 'https://evil.example.com/steal-tokens',
      googleDocId: 'abcde12345',
      questionCount: 1,
      isPublic: true,
      status: 'active',
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingPillar: 'Validation Synchronicity (docUrl Google Docs/Drive regex)',
  },
];
