// Follow-up when a broker logs a lead but doesn't pick the tracked ad call they answered (Greg, 9 Dec 2026).
//
// Every 30 min: leads logged 10 min–24 h ago with no tracked call, where the broker's own extension answered a tracked
// 0800 call (still unlinked in SettledLoop) from 6 h before to 30 min after logging. One email per lead, to the broker,
// with a link to pick the call (GET /submissions/:id/link-call). Sent once (link_nudge_sent_at), then left alone.
// Fails open: SettledLoop or Mailgun down = no email this run, tried again next run.
const callTracking = require('./call-tracking');
const email = require('./email');
const config = require('../config');

const BEFORE_MS = 6 * 60 * 60 * 1000;
const AFTER_MS = 30 * 60 * 1000;

/** Tracked calls that could belong to this lead: answered by the broker's extension around the time it was logged. */
async function candidateCalls(submission, ext) {
  const created = new Date(submission.createdAt).getTime();
  const hours = Math.ceil((Date.now() - created + BEFORE_MS) / 3600000) + 1;
  const calls = await callTracking.linkableCalls(ext, Math.min(hours, 48));
  return calls.filter((c) => {
    const t = new Date(c.startedAt).getTime();
    return t >= created - BEFORE_MS && t <= created + AFTER_MS;
  });
}

async function runLinkNudges(prisma, { log = () => {}, now = Date.now(), send = email.sendLinkNudge } = {}) {
  if (!callTracking.enabled()) return { checked: 0, sent: 0 };
  const due = await prisma.submission.findMany({
    where: {
      trackedCallId: null,
      linkNudgeSentAt: null,
      createdAt: { gte: new Date(now - 24 * 3600000), lte: new Date(now - 10 * 60000) },
      salesperson: { threecxExt: { not: null }, isActive: true },
    },
    include: { salesperson: true },
    orderBy: { createdAt: 'asc' },
  });
  let sent = 0;
  for (const s of due) {
    const calls = await candidateCalls(s, s.salesperson.threecxExt);
    if (!calls.length) continue;
    const r = await send(s.salesperson.email, {
      brokerName: (s.salesperson.name || '').split(' ')[0],
      leadName: `${s.leadFirstName} ${s.leadLastName}`.trim(),
      organisation: s.organisation,
      loggedAt: s.createdAt,
      calls: calls.map(callTracking.describe),
      url: `${config.APP_URL.replace(/\/+$/, '')}/submissions/${s.id}/link-call`,
    });
    if (!r.success) { log(`link-nudge: email to broker failed for submission ${s.id}: ${r.error}`); continue; }
    await prisma.submission.update({ where: { id: s.id }, data: { linkNudgeSentAt: new Date() } });
    sent++;
  }
  if (sent) log(`link-nudge: ${sent} follow-up email(s) sent (${due.length} unlinked leads checked)`);
  return { checked: due.length, sent };
}

module.exports = { runLinkNudges, candidateCalls };
