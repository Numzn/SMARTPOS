import React from 'react';
import { Link } from 'react-router-dom';

/** Plain, centred frame for the unauthenticated pages (register, invitation). */
const PublicShell = ({ title, subtitle, children, wide = false }) => (
  <div className="min-h-screen bg-surface flex flex-col items-center px-4 py-10">
    <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
      <div className="mb-5">
        <div className="text-base font-semibold text-gray-900 tracking-tight">NUMZ POS</div>
        <h1 className="text-xl font-semibold text-gray-900 mt-3">{title}</h1>
        {subtitle && <p className="text-sm text-gray-600 mt-1">{subtitle}</p>}
      </div>
      {children}
      <p className="mt-6 text-xs text-gray-500">
        <Link to="/login" className="text-blue-700 hover:underline">Back to sign in</Link>
      </p>
    </div>
  </div>
);

export default PublicShell;
