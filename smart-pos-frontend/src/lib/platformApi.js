import api from './apiClient';

const qs = (params = {}) => {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : '';
};
const data = (p) => p.then((r) => r.data);

/** NUMZ platform administration (platform owners only). */
export const platformApi = {
  overview: () => data(api.get('/platform/overview')),
  customers: (params) => data(api.get(`/platform/customers${qs(params)}`)),
  customer: (id) => data(api.get(`/platform/customers/${id}`)),
  createCustomer: (body) => data(api.post('/platform/customers', body)),
  suspend: (id, body) => data(api.post(`/platform/customers/${id}/suspend`, body)),
  reactivate: (id) => data(api.post(`/platform/customers/${id}/reactivate`, {})),
  issueInvitation: (id, email) => data(api.post(`/platform/customers/${id}/invitations`, { email })),
  revokeInvitation: (id, invitationId) => data(api.delete(`/platform/customers/${id}/invitations/${invitationId}`)),
  registrations: (params) => data(api.get(`/platform/registrations${qs(params)}`)),
  approve: (id, body = {}) => data(api.post(`/platform/registrations/${id}/approve`, body)),
  reject: (id, reason) => data(api.post(`/platform/registrations/${id}/reject`, { reason })),
  audit: (params) => data(api.get(`/platform/audit${qs(params)}`)),
  emails: (params) => data(api.get(`/platform/emails${qs(params)}`)),
  resendEmail: (id) => data(api.post(`/platform/emails/${id}/resend`, {})),
};

/** Unauthenticated: customer self-registration and invitation acceptance. */
export const publicApi = {
  registrationChallenge: () => data(api.get('/public/registration-challenge')),
  register: (body) => data(api.post('/public/registrations', body)),
  invitation: (token) => data(api.get(`/public/invitations/${encodeURIComponent(token)}`)),
  accept: (token, body) => data(api.post(`/public/invitations/${encodeURIComponent(token)}/accept`, body)),
};

/** The link a person opens to accept an invitation. Built from the token the server shows once. */
export const invitationUrl = (token) => `${window.location.origin}/invite/${token}`;

/** Friendly message + per-field errors from an ApiError. */
export function readError(error, fallback = 'Something went wrong. Please try again.') {
  const d = error?.data || error?.response?.data;
  return { message: d?.error || (error?.kind === 'network' ? error.message : fallback), fields: d?.details && typeof d.details === 'object' ? d.details : {}, code: d?.code };
}
