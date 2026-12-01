// "How did they find Gerrards?" on every phone lead (Greg, 1 Dec 2026). Brokers never asked (0 of 753 inbound
// transcripts Sep–Oct), so the share of phone sales that came from Google Ads was only an estimate (~30%, 20–40%:
// brain clients/gerrards-insurance/analysis/2026-12-01-phone-ad-share). This turns it into a measurement.
//
// Stored on the submission (found_via + found_via_detail), in the GHL note, and on the GHL contact's lead_found_via
// custom field. Keys are stable for reporting; labels are what brokers see and what GHL stores.
const OPTIONS = [
  { key: 'google_ad', label: 'Google ad' },
  { key: 'google_search', label: 'Google search (not an ad)' },
  { key: 'website', label: 'Our website' },
  { key: 'referral', label: 'Referral', detail: 'Who referred them? (optional)' },
  { key: 'existing_client', label: 'Existing client' },
  { key: 'social', label: 'Facebook or Instagram' },
  { key: 'other', label: 'Other', detail: 'Where? (required)', detailRequired: true },
  { key: 'unknown', label: "Didn't say / not sure" },
];
const BY_KEY = Object.fromEntries(OPTIONS.map((o) => [o.key, o]));

/** { key, detail } from the form body, or { error }. */
function parse(body) {
  const key = (body.found_via || '').trim();
  const opt = BY_KEY[key];
  if (!opt) return { error: 'Please say how they found us' };
  const detail = opt.detail ? (body.found_via_detail || '').trim().slice(0, 200) : '';
  if (opt.detailRequired && !detail) return { error: 'Please say where they found us' };
  return { key, detail: detail || null };
}

/** "Referral: Bob at ABC Accounting" — what goes in GHL and on screen. */
function describe(key, detail) {
  const opt = BY_KEY[key];
  if (!opt) return null;
  return detail ? `${opt.label}: ${detail}` : opt.label;
}

module.exports = { OPTIONS, parse, describe };
