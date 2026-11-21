export const ACTION_LABELS = {
  REGISTRATION_SUBMITTED: 'Registration submitted',
  REGISTRATION_APPROVED: 'Registration approved',
  REGISTRATION_REJECTED: 'Registration rejected',
  CUSTOMER_CREATED_MANUAL: 'Customer added by NUMZ',
  TENANT_PROVISIONED: 'Customer provisioned',
  INVITATION_ISSUED: 'Invitation issued',
  INVITATION_REVOKED: 'Invitation revoked',
  INVITATION_ACCEPTED: 'Invitation accepted',
  TENANT_SUSPENDED: 'Customer suspended',
  TENANT_REACTIVATED: 'Customer reactivated',
  PLATFORM_ACCESS_DENIED: 'Platform access denied',
  PLATFORM_OWNER_GRANTED: 'Platform owner created',
};
export const actionLabel = (a) => ACTION_LABELS[a] || a;
