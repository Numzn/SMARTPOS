import React from 'react';
import { useAuth } from '../../contexts/AuthContext';

/**
 * Shown instead of the POS when the server says this person's company is
 * suspended or its workspace is not available. The server already refuses
 * every business request; this just explains why instead of showing a broken app.
 */
const WorkspaceBlocked = ({ workspace, tenant }) => {
  const { logout } = useAuth();
  const suspended = workspace?.code === 'TENANT_SUSPENDED';
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-surface">
      <div className="panel max-w-md w-full">
        <div className="panel-body space-y-3" role="alert">
          <h1 className="text-lg font-semibold text-gray-900">
            {suspended ? 'This company account is suspended' : 'Your workspace is not available yet'}
          </h1>
          {tenant?.name && <p className="text-sm text-gray-600">{tenant.name}</p>}
          <p className="text-sm text-gray-700">
            {workspace?.message ||
              'You cannot use the point of sale right now.'}{' '}
            {suspended ? 'Your records are kept safe.' : ''}
          </p>
          <button type="button" className="btn btn-primary" onClick={logout}>Sign out</button>
        </div>
      </div>
    </div>
  );
};

export default WorkspaceBlocked;
