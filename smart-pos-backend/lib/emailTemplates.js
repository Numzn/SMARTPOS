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

module.exports = { invitationEmail, escapeHtml, plainLine };
