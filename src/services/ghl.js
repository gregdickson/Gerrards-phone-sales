const config = require('../config');

const BASE_URL = 'https://services.leadconnectorhq.com';

async function ghlFetch(method, path, body) {
  const url = `${BASE_URL}${path}`;
  const options = {
    method,
    headers: {
      'Authorization': `Bearer ${config.GHL_API_KEY}`,
      'Content-Type': 'application/json',
      'Version': '2021-07-28',
    },
  };
  if (body) {
    options.body = JSON.stringify(body);
  }

  const res = await fetch(url, options);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  return {
    success: res.ok,
    status: res.status,
    data,
    error: res.ok ? null : (Array.isArray(data.message) ? data.message.join('; ') : (data.message || data.msg || text)).slice(0, 500),
    responseBody: text.slice(0, 10000),
  };
}

async function upsertContact({
  firstName, lastName, phone, email, companyName,
  address1, city, state, country, postalCode,
  source, assignedTo, tags,
}) {
  const result = await ghlFetch('POST', '/contacts/upsert', {
    locationId: config.GHL_LOCATION_ID,
    firstName,
    lastName,
    phone,
    email,
    companyName,
    address1,
    city,
    state,
    country,
    postalCode,
    source,
    assignedTo,
    tags,
  });

  if (result.success && result.data?.contact?.id) {
    return { ...result, data: { id: result.data.contact.id } };
  }
  return result;
}

// Set custom fields on a contact. Keys WITHOUT the `contact.` prefix: the write API stores nothing for prefixed keys
// (lead-distribution found this against live GHL, 6 Aug 2026).
async function setCustomFields(contactId, fields) {
  return ghlFetch('PUT', `/contacts/${contactId}`, {
    customFields: Object.entries(fields).map(([key, value]) => ({ key: key.replace(/^contact\./, ''), field_value: String(value) })),
  });
}

async function addTag(contactId, tag) {
  return ghlFetch('POST', `/contacts/${contactId}/tags`, {
    tags: [tag],
  });
}

async function createNote(contactId, body) {
  return ghlFetch('POST', `/contacts/${contactId}/notes`, {
    body,
  });
}

async function createOpportunity({ pipelineId, stageId, contactId, assignedTo, name }) {
  const result = await ghlFetch('POST', '/opportunities/', {
    pipelineId,
    pipelineStageId: stageId,
    contactId,
    assignedTo,
    name,
    status: 'open',
    locationId: config.GHL_LOCATION_ID,
  });

  if (result.success && result.data?.opportunity?.id) {
    return { ...result, data: { id: result.data.opportunity.id } };
  }
  return result;
}

// Update an existing opportunity — used to write a conversion outcome back to
// GHL (status won/lost + the estimated brokerage as monetaryValue).
async function updateOpportunity(opportunityId, { status, monetaryValue, name }) {
  const body = {};
  if (status) body.status = status;                 // 'won' | 'lost' | 'open' | 'abandoned'
  if (monetaryValue != null) body.monetaryValue = monetaryValue;
  if (name) body.name = name;
  return ghlFetch('PUT', `/opportunities/${opportunityId}`, body);
}

// Search opportunities (cursor-paginated). Used by the lost-sync to pull lost
// opps. Returns { success, status, opportunities, meta }.
async function searchOpportunities({ status, limit = 100, startAfter, startAfterId } = {}) {
  const params = new URLSearchParams({ location_id: config.GHL_LOCATION_ID, limit: String(limit) });
  if (status) params.set('status', status);
  if (startAfter != null) params.set('startAfter', String(startAfter));
  if (startAfterId) params.set('startAfterId', startAfterId);
  const result = await ghlFetch('GET', `/opportunities/search?${params.toString()}`);
  return {
    success: result.success,
    status: result.status,
    opportunities: result.data?.opportunities || [],
    meta: result.data?.meta || {},
    error: result.error,
  };
}

async function listUsers() {
  return ghlFetch('GET', `/users/?locationId=${config.GHL_LOCATION_ID}`);
}

module.exports = {
  setCustomFields,
  upsertContact,
  addTag,
  createNote,
  createOpportunity,
  updateOpportunity,
  searchOpportunities,
  listUsers,
};
