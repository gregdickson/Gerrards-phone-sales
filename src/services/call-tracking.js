// Call tracking link (brain clients/gerrards-insurance/projects/call-tracking/STATUS.md).
//
// A caller rang a tracked 0800 after clicking an ad; SettledLoop matched the call to the click and made a phone lead.
// When the broker logs that caller here, we link the two: SettledLoop marks the call as a confirmed lead and returns its
// lead id, which goes onto the GHL contact's SL Lead ID field. The existing GHL "SettledLoop · Quoted / Won" workflows
// then report quotes and wins against the original ad click.
//
// Everything here fails open: SettledLoop slow, down or not configured = no call picker on the form and no link, and the
// lead is captured exactly as before.
const config = require('../config');

const TIMEOUT_MS = 4000;
const ID_RE = /^[0-9a-f-]{36}$/;

function enabled() {
  return !!config.SETTLEDLOOP_API_KEY;
}

async function slFetch(method, path, body) {
  const url = `${config.SETTLEDLOOP_API_URL}/api/call-tracking/${encodeURIComponent(config.SETTLEDLOOP_TENANT_ID)}/${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      'x-api-key': config.SETTLEDLOOP_API_KEY,
      'x-actor': body?.by || 'phone.gerrards.co.nz',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { success: res.ok, status: res.status, data, responseBody: text };
}

/** Pool calls this extension answered in the last few hours that are not linked yet. Never throws; [] on any problem. */
async function linkableCalls(ext, hours = 6) {
  if (!enabled() || !ext || !/^[0-9]{2,6}$/.test(String(ext))) return [];
  try {
    const r = await slFetch('GET', `linkable?ext=${encodeURIComponent(ext)}&hours=${hours}`);
    return r.success && Array.isArray(r.data?.calls) ? r.data.calls : [];
  } catch {
    return [];
  }
}

/** Link a call to the GHL contact. Shaped like the other pipeline services: { success, status, responseBody, error, data }. */
async function linkCall(trackedCallId, ghlContactId, by) {
  if (!enabled()) return { success: false, error: 'SETTLEDLOOP_API_KEY is not set' };
  if (!ID_RE.test(trackedCallId || '')) return { success: false, error: 'invalid tracked call id' };
  const r = await slFetch('POST', `calls/${trackedCallId}/link`, { ref: ghlContactId, by });
  if (!r.success) return { ...r, error: r.data?.error || `SettledLoop answered ${r.status}` };
  if (!r.data?.leadId) return { ...r, success: false, error: 'SettledLoop returned no lead id' };
  return r;
}

// SettledLoop gives the Google Ads campaign ID; brokers should see a name (enabled Gerrards campaigns, 9 Dec 2026).
const CAMPAIGNS = {
  '21008569587': 'Commercial Property', '21019518421': 'Airbnb & Short Stay', '22653843285': 'Commercial Vehicles',
  '23052611258': 'Google ad (PMax)', '23245209263': 'General Business', '23456617605': 'Rural', '24125580157': 'Landlord',
  '24180273569': 'Google ad (Demand Gen)', '24545184939': 'Google ad (Horowhenua video)',
};
const campaignName = (c) => (c && CAMPAIGNS[String(c)]) || (/^[0-9]{6,}$/.test(String(c || '')) ? 'Google ad' : c);

/** "10:14 · 4 min · 0800 111 002 · cmv-search" for the form. */
function describe(call) {
  const t = new Date(call.startedAt).toLocaleTimeString('en-NZ', { timeZone: 'Pacific/Auckland', hour: 'numeric', minute: '2-digit' });
  const mins = call.talkS ? (call.talkS < 60 ? `${call.talkS} s` : `${Math.round(call.talkS / 60)} min`) : '';
  return [t, mins, campaignName(call.campaign) || (call.products || []).join(', ') || null].filter(Boolean).join(' · ');
}

module.exports = { enabled, linkableCalls, linkCall, describe, ID_RE };
