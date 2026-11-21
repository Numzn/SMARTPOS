import React, { useState } from 'react';
import { Copy, Check, AlertTriangle } from 'lucide-react';
import Modal from '../ui/Modal';
import { invitationUrl } from '../../lib/platformApi';

/**
 * Shows an administrator invitation link exactly once. The server keeps only a
 * hash of the token, so after this dialog closes the link cannot be shown
 * again; "Resend" issues a new one and cancels this one.
 */
const InvitationLinkDialog = ({ invitation, company, onClose }) => {
  const [copied, setCopied] = useState(false);
  if (!invitation) return null;
  const url = invitationUrl(invitation.token);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Administrator invitation"
      description={`Send this one-time link to ${invitation.email}${company ? ` to set up ${company}` : ''}.`}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          I have copied the link
        </button>
      }
    >
      <div className="space-y-3 text-sm">
        <label htmlFor="invite-url" className="label-sys">One-time link</label>
        <div className="flex gap-2">
          <input id="invite-url" readOnly value={url} className="input-sys font-mono text-xs" onFocus={(e) => e.target.select()} />
          <button type="button" className="btn btn-secondary shrink-0" onClick={copy}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="flex gap-2 p-3 border border-amber-300 bg-amber-50 text-amber-900 text-xs rounded" role="note">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            This link is shown <strong>only once</strong> and expires on{' '}
            {new Date(invitation.expiresAt).toLocaleString()}. It works one time. The administrator
            chooses their own password; no password is created or sent for them. If it is lost, send a new
            invitation from the customer page.
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default InvitationLinkDialog;
