import React from 'react';
import { cardTable } from '../../lib/cardTable';
import { shiftStatus } from '../../lib/shiftReport';
import { money } from '../../lib/tillWords';

const formatDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
};

const ShiftsTable = ({ shifts, onView }) => {
  if (!shifts.length) {
    return (
      <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
        No shifts recorded yet. A shift is created when a cashier opens the till.
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow overflow-x-auto">
      <table ref={cardTable} className="phone-cards min-w-full divide-y divide-gray-200">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Shift</th>
            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Cashier</th>
            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Opened</th>
            <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Closed</th>
            <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Float</th>
            <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Variance</th>
            <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-200">
          {shifts.map((shift) => {
            const status = shiftStatus(shift.status, shift.hasDeclaration);
            const variance = shift.variance;
            const varianceTone =
              variance == null
                ? 'text-gray-400'
                : variance === 0
                  ? 'text-gray-700'
                  : variance > 0
                    ? 'text-blue-700'
                    : 'text-red-700';
            return (
              <tr key={shift.id}>
                <td className="px-4 py-3 text-sm font-medium text-gray-900">
                  {shift.shiftNumber || '—'}
                  {shift.till && <span className="font-normal text-gray-500"> · {shift.till.name}</span>}
                </td>
                <td className="px-4 py-3 text-sm text-gray-700">{shift.cashier?.name || '—'}</td>
                <td className="px-4 py-3 text-sm">
                  <span className={`px-2 py-0.5 rounded text-xs font-medium ${status.classes}`}>{status.label}</span>
                </td>
                <td className="px-4 py-3 text-sm text-gray-500">{formatDateTime(shift.openedAt)}</td>
                <td className="px-4 py-3 text-sm text-gray-500">{formatDateTime(shift.closedAt)}</td>
                <td className="px-4 py-3 text-sm text-right text-gray-700">
                  {money(shift.openingFloat)}
                </td>
                <td className={`px-4 py-3 text-sm text-right ${varianceTone}`}>
                  {variance == null ? '—' : money(variance)}
                </td>
                <td className="px-4 py-3 text-right text-sm">
                  <button onClick={() => onView(shift)} className="text-blue-600 hover:text-blue-800">
                    Report
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export default ShiftsTable;
