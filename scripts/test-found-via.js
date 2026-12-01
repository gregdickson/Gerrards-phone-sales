// "How did they find Gerrards?": parse rules + the FOUND_VIA pipeline step, with GHL stubbed (never calls GHL).
// Run: node scripts/test-found-via.js
const assert = require('assert/strict');
for (const k of ['APP_URL','COOKIE_SECRET','DATABASE_URL','GHL_API_KEY','GHL_LOCATION_ID','GHL_PIPELINE_ID','GHL_STAGE_ID','MAILGUN_API_KEY','MAILGUN_DOMAIN','EMAIL_FROM','GOOGLE_PLACES_API_KEY','NUACOM_EMAIL','NUACOM_PASSWORD','OPENAI_API_KEY']) process.env[k] ||= 'test';
process.env.NODE_ENV = 'production'; // skip .env loading
const fv = require('../src/services/found-via');
const ghl = require('../src/services/ghl');
let n = 0; const ok = (m) => { n++; console.log('ok', m); };

assert.equal(fv.parse({}).error, 'Please say how they found us'); ok('no answer is refused');
assert.equal(fv.parse({ found_via: 'tv' }).error, 'Please say how they found us'); ok('unknown key is refused');
assert.deepEqual(fv.parse({ found_via: 'google_ad', found_via_detail: 'ignored' }), { key: 'google_ad', detail: null }); ok('detail ignored where not asked');
assert.deepEqual(fv.parse({ found_via: 'referral' }), { key: 'referral', detail: null }); ok('referral detail optional');
assert.equal(fv.parse({ found_via: 'other', found_via_detail: '  ' }).error, 'Please say where they found us'); ok('other needs detail');
assert.equal(fv.describe('referral', 'Bob, ABC Accounting'), 'Referral: Bob, ABC Accounting'); ok('describe with detail');

(async () => {
  const calls = []; ghl.setCustomFields = async (id, f) => { calls.push([id, f]); return { success: true, status: 200, responseBody: '{}' }; };
  const events = []; const prisma = { submissionEvent: { create: async ({ data }) => events.push(data) } };
  const { writeFoundVia } = require('../src/services/submission-processor');
  await writeFoundVia(prisma, { id: 's1', foundVia: 'other', foundViaDetail: 'Trade show' }, 'c1');
  assert.deepEqual(calls[0], ['c1', { lead_found_via: 'Other: Trade show' }]);
  assert.equal(events[0].step, 'FOUND_VIA'); assert.equal(events[0].succeeded, true); ok('FOUND_VIA writes lead_found_via and logs the step');
  const { SubmissionStep } = require('@prisma/client');
  assert.ok(SubmissionStep.FOUND_VIA && SubmissionStep.CALL_LINK); ok('enum has FOUND_VIA and CALL_LINK');
  console.log(`${n}/${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
