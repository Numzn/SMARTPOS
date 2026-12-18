'use strict';

/**
 * Fixed email templates. Only these texts are ever sent: applicants and
 * platform staff never write the body, and every value is escaped. There is
 * no tracking pixel and no redirecting link, because the invitation link
 * carries a one-time credential.
 */

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (ch) => ESCAPE[ch]);

// Subjects must be one line and plain, whatever the business typed.
const plainLine = (value, max) =>
  String(value || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

// Fixed texts for staff invited by someone in their business. The inviter writes nothing, and
// every value is escaped. The link is the only credential, so there is no tracking and no redirect.
function staffInvitationEmail({ businessName, inviterName, roleLabel, inviteUrl, accessEndsAt }) {
  const name = plainLine(businessName, 120) || 'a business';
  const by = plainLine(inviterName, 80) || 'Someone in the business';
  const role = plainLine(roleLabel, 40) || 'team member';
  const ends = accessEndsAt ? new Date(accessEndsAt).toISOString().slice(0, 10) : null;
  const subject = `You are invited to ${name} on NUMZ POS`;
  const text = [
    'Hello,',
    '',
    `${by} has invited you to join ${name} on NUMZ POS as ${role}.`,
    ...(ends ? [`Your access is set to end on ${ends}.`] : []),
    '',
    'Accept with this one-time link:',
    inviteUrl,
    '',
    'The link works once and expires in 72 hours.',
    'NUMZ will never ask for your password by email.',
    'If you did not expect this, ignore it and do not forward the link.',
    '',
    'NUMZ',
  ].join('\n');
  const html = [
    '<p>Hello,</p>',
    `<p>${escapeHtml(by)} has invited you to join <strong>${escapeHtml(name)}</strong> on NUMZ POS as <strong>${escapeHtml(role)}</strong>.</p>`,
    ...(ends ? [`<p>Your access is set to end on ${escapeHtml(ends)}.</p>`] : []),
    '<p>Accept with this one-time link:</p>',
    `<p><a href="${escapeHtml(inviteUrl)}">Accept the invitation</a></p>`,
    '<p>The link works once and expires in 72 hours. NUMZ will never ask for your password by email.</p>',
    '<p>If you did not expect this, ignore it and do not forward the link.</p>',
    '<p>NUMZ</p>',
  ].join('\n');
  return { subject, text, html };
}

// Tells an Owner that powerful access was given. Names are written by people, so they are cleaned.
function accessNoticeEmail({ businessName, granteeName, roleLabel, grantedBy, via, at, reviewUrl }) {
  const name = plainLine(businessName, 120) || 'your business';
  const who = safeName(granteeName);
  const role = plainLine(roleLabel, 40) || 'a role';
  const by = grantedBy ? safeName(grantedBy) : 'someone';
  const when = at ? new Date(at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '';
  const how = via === 'invitation' ? 'by accepting an invitation' : via === 'ownership' ? 'through an ownership change' : 'through a role change';
  const subject = `NUMZ POS: ${role} access given at ${name}`;
  const text = [
    `${who} now has ${role} access at ${name}, ${how} sent by ${by}${when ? ` (${when})` : ''}.`,
    '',
    'If you did not expect this, sign in and review your staff list:',
    reviewUrl,
    '',
    'You get this notice for every Owner, Administrator and Auditor access given.',
  ].join('\n');
  const html = [
    `<p>${escapeHtml(who)} now has <strong>${escapeHtml(role)}</strong> access at ${escapeHtml(name)}, ${escapeHtml(how)} sent by ${escapeHtml(by)}${when ? ` (${escapeHtml(when)})` : ''}.</p>`,
    '<p>If you did not expect this, sign in and review your staff list:</p>',
    `<p><a href="${escapeHtml(reviewUrl)}">Review staff</a></p>`,
    '<p>You get this notice for every Owner, Administrator and Auditor access given.</p>',
  ].join('\n');
  return { subject, text, html };
}

function invitationEmail({ businessName, inviteUrl }) {
  const name = plainLine(businessName, 120) || 'your business';
  const subject = `Your NUMZ POS account for ${name} is ready`;
  const text = [
    'Hello,',
    '',
    `Your application for ${name} on NUMZ POS has been approved.`,
    '',
    'Create your administrator login with this one-time link:',
    inviteUrl,
    '',
    'The link works once and expires in 72 hours.',
    'NUMZ will never ask for your password by email.',
    'If you did not expect this email, ignore it and do not forward the link.',
    '',
    'NUMZ',
  ].join('\n');
  const html = [
    '<p>Hello,</p>',
    `<p>Your application for <strong>${escapeHtml(name)}</strong> on NUMZ POS has been approved.</p>`,
    '<p>Create your administrator login with this one-time link:</p>',
    `<p><a href="${escapeHtml(inviteUrl)}">Create your login</a></p>`,
    '<p>The link works once and expires in 72 hours. NUMZ will never ask for your password by email.</p>',
    '<p>If you did not expect this email, ignore it and do not forward the link.</p>',
    '<p>NUMZ</p>',
  ].join('\n');
  return { subject, text, html };
}

// Company names are written by strangers on a public form. They appear only in the
// body, one per line, trimmed, with anything that looks like a link replaced, so the
// owner's mail client has nothing to turn into a clickable address.
const safeName = (value) =>
  plainLine(value, 60)
    .replace(/(?:https?:\/\/|www\.)\S*/gi, '[link]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[address]') || '(no name)';

function registrationAlertEmail({ newCount, waiting, names, portalUrl }) {
  const n = Number(newCount) || 0;
  const w = Number(waiting) || n;
  const shown = (names || []).map(safeName);
  const more = n - shown.length;
  const subject = 'NUMZ POS: new registrations waiting';
  const headline = `${n} new registration${n === 1 ? ' is' : 's are'} waiting for review (${w} waiting in total).`;
  const text = [
    headline,
    '',
    'Company names:',
    ...shown.map((name) => `- ${name}`),
    ...(more > 0 ? [`- and ${more} more`] : []),
    '',
    'Review them here:',
    portalUrl,
    '',
    'At most one alert is sent per hour. No applicant details are included.',
  ].join('\n');
  const html = [
    `<p>${escapeHtml(headline)}</p>`,
    '<p>Company names:</p>',
    `<ul>${shown.map((name) => `<li>${escapeHtml(name)}</li>`).join('')}${more > 0 ? `<li>and ${more} more</li>` : ''}</ul>`,
    `<p><a href="${escapeHtml(portalUrl)}">Review the registrations</a></p>`,
    '<p>At most one alert is sent per hour. No applicant details are included.</p>',
  ].join('\n');
  return { subject, text, html };
}

module.exports = { invitationEmail, staffInvitationEmail, accessNoticeEmail, registrationAlertEmail, escapeHtml, plainLine };
