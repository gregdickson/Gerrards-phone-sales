// Call tracking link: end-to-end check against a running SettledLoop (local test API or staging), GHL STUBBED.
//   SETTLEDLOOP_API_URL=http://localhost:4100 SETTLEDLOOP_TENANT_ID=dni-test SETTLEDLOOP_API_KEY=... node scripts/test-call-link.js
// Needs the seeded call 22222222-0000-4000-8000-000000000001 (45 s, ext 113, matched to an ad click).
// Never talks to GHL: setCustomFields is replaced before the pipeline step runs.
const assert = require('node:assert/strict');
for (const k of ['APP_URL', 'COOKIE_SECRET', 'DATABASE_URL', 'GHL_API_KEY', 'GHL_LOCATION_ID', 'GHL_PIPELINE_ID', 'GHL_STAGE_ID',
  'MAILGUN_API_KEY', 'MAILGUN_DOMAIN', 'EMAIL_FROM', 'GOOGLE_PLACES_API_KEY', 'NUACOM_EMAIL', 'NUACOM_PASSWORD', 'OPENAI_API_KEY']) process.env[k] ||= 'test';
process.env.NODE_ENV = 'production'; // skip .env loading

const ghl = require('../src/services/ghl');
const ghlWrites = [];
ghl.setCustomFields = async (contactId, fields) => { ghlWrites.push({ contactId, fields }); return { success: true, status: 200 }; };
const callTracking = require('../src/services/call-tracking');
const { linkTrackedCall } = require('../src/services/submission-processor');

const CALL = '22222222-0000-4000-8000-000000000001';
(async () => {
  const pass = (s) => console.log('PASS', s);

  assert.deepEqual(await callTracking.linkableCalls(''), []);
  assert.deepEqual(await callTracking.linkableCalls('abc'), []);
  pass('no / bad extension → no calls, no request');

  const calls = await callTracking.linkableCalls('113');
  assert.equal(calls.length, 1); assert.equal(calls[0].id, CALL); assert.equal(calls[0].campaign, 'cmv-search');
  pass(`ext 113 is offered only its own recent unlinked call: "${callTracking.describe(calls[0])}"`);
  assert.equal((await callTracking.linkableCalls('110')).length, 1);
  pass('another broker sees only their own call');

  // the pipeline step, with a fake prisma that records what the step writes
  const events = [], updates = [];
  const prisma = {
    submissionEvent: { create: async ({ data }) => events.push(data) },
    submission: { update: async ({ data }) => updates.push(data) },
  };
  const submission = { id: 'sub_1', trackedCallId: CALL, salesperson: { name: 'Test Broker' } };
  const r = await linkTrackedCall(prisma, submission, 'ghl_contact_A');
  assert.equal(r.success, true, r.error);
  assert.equal(events.at(-1).step, 'CALL_LINK'); assert.equal(events.at(-1).succeeded, true);
  const leadId = updates[0].slLeadId;
  assert.match(leadId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(ghlWrites[0], { contactId: 'ghl_contact_A', fields: { sl_lead_id: leadId } });
  pass(`CALL_LINK step: SettledLoop made lead ${leadId.slice(0, 8)}… and it was written to the GHL contact's sl_lead_id`);

  assert.equal((await callTracking.linkableCalls('113')).length, 0);
  pass('once linked, the call is no longer offered');

  const again = await callTracking.linkCall(CALL, 'ghl_contact_A', 'Test Broker');
  assert.equal(again.success, true); assert.equal(again.data.leadId, leadId);
  pass('re-linking the same contact (an admin retry) returns the same lead, no second lead');

  const other = await callTracking.linkCall(CALL, 'ghl_contact_B', 'Someone');
  assert.equal(other.success, false); assert.equal(other.status, 409);
  pass('the call cannot be linked to a second contact');

  const off = require('../src/config'); const key = off.SETTLEDLOOP_API_KEY; off.SETTLEDLOOP_API_KEY = '';
  assert.deepEqual(await callTracking.linkableCalls('113'), []);
  off.SETTLEDLOOP_API_KEY = key;
  const down = require('../src/config'); const url = down.SETTLEDLOOP_API_URL; down.SETTLEDLOOP_API_URL = 'http://localhost:9';
  assert.deepEqual(await callTracking.linkableCalls('113'), []);
  down.SETTLEDLOOP_API_URL = url;
  pass('not configured or SettledLoop down → form shows no picker (fails open)');
  console.log('\nALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
