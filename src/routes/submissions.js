const crypto = require('crypto');
const authenticate = require('../middleware/authenticate');
const config = require('../config');
const callTracking = require('../services/call-tracking');
const foundVia = require('../services/found-via');
const { candidateCalls } = require('../services/link-nudge');
const { linkTrackedCall, writeFoundVia } = require('../services/submission-processor');

async function submissionRoutes(fastify) {
  fastify.addHook('preHandler', authenticate);

  // GET /new — lead capture form
  fastify.get('/new', async (request, reply) => {
    const categorySlug = request.query.category;
    if (!categorySlug) {
      reply.flash('error', 'Please select a category first.');
      return reply.redirect('/');
    }

    const category = await fastify.prisma.insuranceCategory.findUnique({
      where: { slug: categorySlug },
    });
    if (!category || !category.isActive) {
      reply.flash('error', 'Invalid or inactive category.');
      return reply.redirect('/');
    }

    const leadSources = await fastify.prisma.leadSource.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });

    // Call tracking: the tracked-0800 calls this broker answered recently, offered as "which call was this?".
    const trackedCalls = await callTracking.linkableCalls(request.user.threecxExt);

    return reply.view('form.ejs', {
      pageTitle: `New Lead — ${category.label}`,
      user: request.user,
      category,
      leadSources,
      trackedCalls,
      describeCall: callTracking.describe,
      foundViaOptions: foundVia.OPTIONS,
      csrfToken: await reply.generateCsrf(),
      googlePlacesApiKey: config.GOOGLE_PLACES_API_KEY,
      // Idempotency key for this form render — claimed on submit so a
      // double-click / resubmit can't create a second lead.
      submitToken: crypto.randomUUID(),
      values: {},
      errors: {},
    });
  });

  // POST /new — submit lead
  fastify.post('/new', async (request, reply) => {
    const body = request.body;
    const errors = {};

    // Validate required fields
    if (!body.lead_first_name?.trim()) errors.lead_first_name = 'First name is required';
    if (!body.lead_last_name?.trim()) errors.lead_last_name = 'Last name is required';
    if (!body.lead_phone?.trim()) errors.lead_phone = 'Phone is required';
    if (!body.lead_email?.trim()) errors.lead_email = 'Email is required';
    if (!body.organisation?.trim()) errors.organisation = 'Organisation is required';
    if (!body.street_address?.trim()) errors.street_address = 'Street address is required';
    if (!body.city?.trim()) errors.city = 'City is required';
    if (!body.state?.trim()) errors.state = 'State is required';
    if (!body.country?.trim()) errors.country = 'Country is required';
    if (!body.postal_code?.trim()) errors.postal_code = 'Postal code is required';
    if (!body.lead_source_id?.trim()) errors.lead_source_id = 'Lead source is required';
    if (!body.notes?.trim()) errors.notes = 'Notes are required';
    const found = foundVia.parse(body);
    if (found.error) errors.found_via = found.error;
    if (!body.category_id?.trim()) errors.category_id = 'Category is required';

    const category = await fastify.prisma.insuranceCategory.findUnique({
      where: { id: body.category_id || '' },
    });
    if (!category) errors.category_id = 'Invalid category';

    if (Object.keys(errors).length > 0) {
      const leadSources = await fastify.prisma.leadSource.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      });
      const trackedCalls = await callTracking.linkableCalls(request.user.threecxExt);
      return reply.code(422).view('form.ejs', {
        pageTitle: `New Lead — ${category?.label || 'Unknown'}`,
        user: request.user,
        category: category || { label: 'Unknown', slug: '' },
        leadSources,
        trackedCalls,
        describeCall: callTracking.describe,
        foundViaOptions: foundVia.OPTIONS,
        csrfToken: await reply.generateCsrf(),
        googlePlacesApiKey: config.GOOGLE_PLACES_API_KEY,
        // Carry the same token through a validation re-render: no row was
        // created, so the eventual successful submit stays idempotent.
        submitToken: body.submit_token?.trim() || crypto.randomUUID(),
        values: body,
        errors,
      });
    }

    // Create submission. The submit_token unique constraint makes this the
    // idempotency point: a duplicate POST (double-click, back-button resubmit,
    // or a true concurrent race) hits P2002 and is sent to the original
    // submission instead of creating a second lead.
    const submitToken = body.submit_token?.trim() || crypto.randomUUID();
    let submission;
    try {
      submission = await fastify.prisma.submission.create({
        data: {
          salespersonUserId: request.user.id,
          insuranceCategoryId: body.category_id,
          leadSourceId: body.lead_source_id,
          leadFirstName: body.lead_first_name.trim(),
          leadLastName: body.lead_last_name.trim(),
          leadEmail: body.lead_email.trim(),
          leadPhone: body.lead_phone.trim(),
          organisation: body.organisation?.trim() || null,
          addressLine: body.street_address?.trim() || null,
          city: body.city?.trim() || null,
          state: body.state?.trim() || null,
          country: body.country?.trim() || 'NZ',
          postalCode: body.postal_code?.trim() || null,
          notes: body.notes.trim(),
          foundVia: found.key,
          foundViaDetail: found.detail,
          trackedCallId: callTracking.ID_RE.test(body.tracked_call_id || '') ? body.tracked_call_id : null,
          submitToken,
        },
      });
    } catch (err) {
      if (err.code === 'P2002') {
        // This token already produced a lead — duplicate submit. Send the
        // user to the original confirmation rather than create a second row.
        const existing = await fastify.prisma.submission.findUnique({
          where: { submitToken },
        });
        if (existing) {
          fastify.log.warn({ submitToken, submissionId: existing.id }, 'Duplicate submit blocked');
          return reply.redirect(`/submissions/${existing.id}`);
        }
      }
      throw err;
    }

    // Process submission inline
    const { processSubmission } = require('../services/submission-processor');
    try {
      await processSubmission(fastify.prisma, submission.id);
    } catch (err) {
      fastify.log.error({ err, submissionId: submission.id }, 'Submission processing error');
    }

    return reply.redirect(`/submissions/${submission.id}`);
  });

  // GET /submissions/:id — confirmation page
  fastify.get('/submissions/:id', async (request, reply) => {
    const submission = await fastify.prisma.submission.findUnique({
      where: { id: request.params.id },
      include: {
        category: true,
        leadSource: true,
        events: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!submission || submission.salespersonUserId !== request.user.id) {
      reply.flash('error', 'Submission not found.');
      return reply.redirect('/');
    }

    return reply.view('confirmation.ejs', {
      pageTitle: 'Submission',
      user: request.user,
      submission,
      foundViaText: foundVia.describe(submission.foundVia, submission.foundViaDetail),
      csrfToken: await reply.generateCsrf(),
    });
  });

  // "Which call was this?" after the fact: from the follow-up email (src/services/link-nudge.js) or the confirmation page.
  async function loadOwn(request) {
    const s = await fastify.prisma.submission.findUnique({ where: { id: request.params.id }, include: { salesperson: true } });
    return s && s.salespersonUserId === request.user.id ? s : null;
  }

  fastify.get('/submissions/:id/link-call', async (request, reply) => {
    const submission = await loadOwn(request);
    if (!submission) { reply.flash('error', 'Submission not found.'); return reply.redirect('/'); }
    const calls = submission.trackedCallId ? [] : await candidateCalls(submission, request.user.threecxExt);
    return reply.view('link-call.ejs', {
      pageTitle: 'Which call was this?', user: request.user, submission, calls,
      describeCall: callTracking.describe, csrfToken: await reply.generateCsrf(),
    });
  });

  fastify.post('/submissions/:id/link-call', async (request, reply) => {
    const submission = await loadOwn(request);
    if (!submission) { reply.flash('error', 'Submission not found.'); return reply.redirect('/'); }
    const back = `/submissions/${submission.id}`;
    const picked = (request.body.tracked_call_id || '').trim();
    if (!picked) { reply.flash('success', 'Thanks. Left as not an ad call.'); return reply.redirect(back); }
    if (submission.trackedCallId) { reply.flash('success', 'This lead is already linked to a call.'); return reply.redirect(back); }
    const calls = await candidateCalls(submission, request.user.threecxExt);
    if (!calls.some((c) => c.id === picked)) { reply.flash('error', 'That call is no longer available to link.'); return reply.redirect(back); }
    if (!submission.ghlContactId) { reply.flash('error', 'This lead has no GHL contact yet, so the call cannot be linked. Ask an admin.'); return reply.redirect(back); }
    // A tracked call came from an ad click, so "Didn't say" becomes "Google ad" (any other answer the broker gave is kept).
    const data = { trackedCallId: picked };
    if (!submission.foundVia || submission.foundVia === 'unknown') data.foundVia = 'google_ad';
    const updated = await fastify.prisma.submission.update({ where: { id: submission.id }, data, include: { salesperson: true } });
    const r = await linkTrackedCall(fastify.prisma, updated, updated.ghlContactId);
    if (data.foundVia) await writeFoundVia(fastify.prisma, updated, updated.ghlContactId);
    reply.flash(r.success ? 'success' : 'error', r.success ? 'Call linked. Thanks!' : 'Saved, but the link failed. An admin will retry it.');
    return reply.redirect(back);
  });

  // GET /my-submissions — recent submissions
  fastify.get('/my-submissions', async (request, reply) => {
    const submissions = await fastify.prisma.submission.findMany({
      where: { salespersonUserId: request.user.id },
      include: { category: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    return reply.view('my-submissions.ejs', {
      pageTitle: 'My Submissions',
      user: request.user,
      submissions,
      csrfToken: await reply.generateCsrf(),
    });
  });
}

module.exports = submissionRoutes;
