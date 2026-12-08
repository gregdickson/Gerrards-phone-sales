// Link-nudge follow-up: who gets an email and who doesn't. Prisma, SettledLoop and Mailgun are stubbed (nothing real is called).
// Run: node scripts/test-link-nudge.js
const assert = require('assert');
for (const k of ['COOKIE_SECRET','DATABASE_URL','GHL_API_KEY','GHL_LOCATION_ID','GHL_PIPELINE_ID','GHL_STAGE_ID','MAILGUN_API_KEY','MAILGUN_DOMAIN','EMAIL_FROM','GOOGLE_PLACES_API_KEY','NUACOM_EMAIL','NUACOM_PASSWORD','OPENAI_API_KEY']) process.env[k] ||= 'test';
process.env.APP_URL = 'https://phone.example/'; process.env.SETTLEDLOOP_API_KEY = 'test'; process.env.NODE_ENV = 'production';
const callTracking = require('../src/services/call-tracking');
const ok = (m) => console.log('ok -', m);

const NOW = Date.parse('2026-12-09T03:00:00Z');
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
// Unlinked tracked calls SettledLoop would offer, per extension.
const SL = {
  '118': [{ id: '11111111-1111-1111-1111-111111111111', startedAt: iso(NOW - 3 * H - 5 * 60000), talkS: 240, campaign: '23245209263' }],
  '112': [{ id: '22222222-2222-2222-2222-222222222222', startedAt: iso(NOW - 20 * H), talkS: 60 }],
};
callTracking.linkableCalls = async (ext) => SL[ext] || [];

const subs = [
  { id: 'a', createdAt: new Date(NOW - 3 * H), leadFirstName: 'Ann', leadLastName: 'A', salesperson: { threecxExt: '118', email: 'j@x', name: 'Jordan C' } }, // call 5 min before: nudge
  { id: 'b', createdAt: new Date(NOW - 2 * H), leadFirstName: 'Bob', leadLastName: 'B', salesperson: { threecxExt: '112', email: 'c@x', name: 'Cohen' } },   // call 18 h before: no
  { id: 'c', createdAt: new Date(NOW - 3 * H), leadFirstName: 'Cat', leadLastName: 'C', salesperson: { threecxExt: '999', email: 'z@x', name: 'Z' } },       // no calls: no
];
let where, updates = [];
const prisma = { submission: {
  findMany: async (q) => { where = q.where; return subs; },
  update: async (q) => { updates.push(q); return {}; },
} };
const { runLinkNudges } = require('../src/services/link-nudge');

(async () => {
  const sent = [];
  const r = await runLinkNudges(prisma, { now: NOW, send: async (to, d) => { sent.push({ to, d }); return { success: true }; } });
  assert.equal(where.trackedCallId, null); assert.equal(where.linkNudgeSentAt, null); ok('only unlinked, never-nudged leads');
  assert.equal(where.createdAt.lte.getTime(), NOW - 10 * 60000); assert.equal(where.createdAt.gte.getTime(), NOW - 24 * H); ok('10 min to 24 h old');
  assert.deepEqual(r, { checked: 3, sent: 1 }); ok('one nudge: the lead logged soon after a tracked call');
  assert.equal(sent[0].to, 'j@x'); assert.equal(sent[0].d.brokerName, 'Jordan'); assert.equal(sent[0].d.url, 'https://phone.example/submissions/a/link-call');
  assert.match(sent[0].d.calls[0], /4 min · General Business/); ok('email goes to that broker with the pick link and the call');
  assert.deepEqual(updates.map((u) => u.where.id), ['a']); ok('marked sent so it is never repeated');

  updates = [];
  const r2 = await runLinkNudges(prisma, { now: NOW, send: async () => ({ success: false, error: 'down' }) });
  assert.equal(r2.sent, 0); assert.equal(updates.length, 0); ok('failed email is not marked sent (retried next run)');

  const email = require('../src/services/email');
  assert.equal(typeof email.sendLinkNudge, 'function'); ok('sendLinkNudge exported');
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
