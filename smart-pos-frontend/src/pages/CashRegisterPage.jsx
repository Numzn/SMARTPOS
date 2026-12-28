import { notify } from '../lib/notify';
import React, { useState, useEffect, useCallback } from 'react';
import ReconcileModal from '../components/shifts/ReconcileModal';
import AddAdjustmentModal from '../components/shifts/AddAdjustmentModal';
import VarianceBadge from '../components/shifts/VarianceBadge';
import ShiftReportPanel from '../components/shifts/ShiftReportPanel';
import ShiftsTable from '../components/shifts/ShiftsTable';
import ShiftTransactionJournal from '../components/shifts/ShiftTransactionJournal';
import SupervisorApprovalModal from '../components/cashier/modern/SupervisorApprovalModal';
import { shiftApi } from '../services/shiftService';
import { usePermissions } from '../hooks/usePermissions';
import { useBackToClose } from '../hooks/useBackToClose';
import { forgetTill, recall, useKeptState } from '../lib/screenCache';
import PageLoading from '../components/ui/PageLoading';

/**
 * Back-office monitoring and reconciliation — Active Tills, Pending
 * Reconciliation, Shift History. Deliberately NOT where anyone operates
 * their own till: a shift starts automatically and is ended exclusively
 * from /cashier's Shift & Cash tools (see useShiftInitialization,
 * useEndShiftFlow) — this page only ever acts on shifts store-wide, never
 * "mine."
 */
const CashRegisterPage = () => {
  const { canAccess } = usePermissions();
  const canReconcile = canAccess.reconcileShift; // count + close ANY eligible shift, never own
  const canViewAll = canAccess.viewAllShifts; // full store-wide shift list
  const canReopen = canAccess.reopenShift; // also gates cancelling a stuck INITIALIZING shift
  const canAdjust = canAccess.adjustShift;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Decided on arrival: on a first visit, one list landing must not show the others as empty.
  const [remembered] = useState(() =>
    Boolean((!canViewAll || (recall('cash:shifts') && recall('cash:tills'))) && (!canReconcile || recall('cash:pending')))
  );
  const [pendingQueue, setPendingQueue] = useKeptState('cash:pending', []);
  const [activeTills, setActiveTills] = useKeptState('cash:tills', []);
  const [shifts, setShifts] = useKeptState('cash:shifts', []);

  const [reconcileTarget, setReconcileTarget] = useState(null); // { shift, zReport }
  const [historyReport, setHistoryReport] = useState(null);
  const [adjustTarget, setAdjustTarget] = useState(null); // { shift, variance }
  const [closedReport, setClosedReport] = useState(null);
  // Shift whose transaction journal is open, if any.
  const [journalShiftId, setJournalShiftId] = useState(null);
  useBackToClose(Boolean(historyReport), () => setHistoryReport(null));

  // Force-ending an OPEN shift on someone else's behalf (a supervisor
  // stepping in for a cashier who's gone, or bulk end-of-day cleanup) — the
  // endShift() route already allows a shifts:reconcile holder to end ANY
  // shift, not just their own; this is just the first UI wired to it. Each
  // SHIFT_END approval ticket is minted for one specific shiftId (see
  // lib/approval.js), so ending several shifts always means a fresh
  // supervisor PIN entry per shift — "End All" queues them one at a time
  // rather than silently bulk-ending everything off a single PIN.
  const [endTarget, setEndTarget] = useState(null); // shift currently in the approval modal
  const [endQueue, setEndQueue] = useState([]); // remaining shifts queued behind it

  const loadPendingQueue = useCallback(async () => {
    if (!canReconcile) return;
    setPendingQueue(await shiftApi.fetchPendingReconciliation());
  }, [canReconcile]);

  const loadActiveTills = useCallback(async () => {
    if (!canViewAll) return;
    setActiveTills(await shiftApi.fetchActiveTills());
  }, [canViewAll]);

  const loadHistory = useCallback(async () => {
    if (!canViewAll) return;
    setShifts(await shiftApi.fetchShifts());
  }, [canViewAll]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([loadPendingQueue(), loadActiveTills(), loadHistory()]);
    } catch (err) {
      setError(err?.data?.error || err.message || 'Failed to load cash register');
    } finally {
      setLoading(false);
    }
  }, [loadPendingQueue, loadActiveTills, loadHistory]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runAction = async (fn, failureMessage) => {
    setSaving(true);
    // The till must not come back showing a shift as it was before this.
    forgetTill();
    try {
      await fn();
      await Promise.all([loadPendingQueue(), loadActiveTills(), loadHistory()]);
    } catch (err) {
      notify(`${failureMessage}: ${err?.data?.error || err.message}`);
    } finally {
      setSaving(false);
    }
  };

  // Advances the queue once the modal has closed (endTarget -> null) — done
  // as its own effect, not inline in handleEndApproved, so the modal always
  // sees a real false->true transition between shifts and resets its PIN
  // field instead of silently carrying over from the previous approval.
  useEffect(() => {
    if (endTarget || endQueue.length === 0) return;
    setEndTarget(endQueue[0]);
    setEndQueue(endQueue.slice(1));
  }, [endTarget, endQueue]);

  const requestEndShift = (shift) => {
    setEndQueue([]);
    setEndTarget(shift);
  };

  const requestEndAllOpenTills = () => {
    const openShifts = activeTills.filter((s) => s.status === 'OPEN');
    if (openShifts.length === 0) return;
    setEndTarget(openShifts[0]);
    setEndQueue(openShifts.slice(1));
  };

  const cancelEndQueue = () => {
    setEndTarget(null);
    setEndQueue([]);
  };

  const handleEndApproved = ({ approvalId }) => {
    if (!endTarget) return;
    const shiftId = endTarget.id;
    setEndTarget(null); // closes the modal now; the queue effect advances to the next one
    runAction(() => shiftApi.endShift(shiftId, { approvalId }), 'Error ending shift');
  };

  const openReconcileModal = async (shift) => {
    try {
      const zReport = await shiftApi.fetchZReport(shift.id);
      setReconcileTarget({ shift, zReport });
    } catch (err) {
      notify(`Error loading Z-report: ${err?.data?.error || err.message}`);
    }
  };

  const handleReconcile = ({ notes }) =>
    runAction(async () => {
      const shiftId = reconcileTarget.shift.id;
      await shiftApi.closeShift(shiftId, { notes });
      setReconcileTarget(null);
      setClosedReport(await shiftApi.fetchShiftReport(shiftId));
    }, 'Error reconciling shift');

  const handleAddAdjustment = ({ reason, resolutionNote }) =>
    runAction(async () => {
      await shiftApi.createAdjustment(adjustTarget.shift.id, { reason, resolutionNote });
      setAdjustTarget(null);
    }, 'Error adding adjustment');

  const openHistoryReport = async (shift) => {
    try {
      setHistoryReport(await shiftApi.fetchShiftReport(shift.id));
    } catch (err) {
      notify(`Error loading shift report: ${err?.data?.error || err.message}`);
    }
  };

  const handleReopen = async (shift) => {
    if (!window.confirm(`Reopen shift ${shift.shiftNumber || shift.id}? It returns to Pending Reconciliation.`)) return;
    await runAction(async () => {
      await shiftApi.reopenShift(shift.id);
      setHistoryReport(null);
    }, 'Error reopening shift');
  };

  // The escape hatch for a cashier stuck on the opening-cash prompt
  // (crash, abandoned browser, transferred branches) — without this,
  // the DB-level uniqueness that makes auto-shift-creation race-safe would
  // also permanently lock that user out of ever getting another shift.
  const handleCancelInitialization = async (shift) => {
    if (
      !window.confirm(
        `Cancel the stuck shift ${shift.shiftNumber} for ${shift.user?.name || 'this cashier'}? They'll get a fresh opening-cash prompt next time they open the till.`
      )
    ) {
      return;
    }
    await runAction(async () => {
      await shiftApi.cancelInitialization(shift.id);
    }, 'Error cancelling shift');
  };

  if (loading && !remembered) {
    return <PageLoading />;
  }

  const awaitingDeclaration = pendingQueue.filter((s) => !s.hasDeclaration);
  const declaredAwaitingReview = pendingQueue.filter((s) => s.hasDeclaration);

  return (
    <div className="space-y-6 p-4 sm:p-6 max-md:p-0">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 max-md:hidden">Cash Register</h1>
        <p className="text-gray-600 max-md:hidden">Monitor active tills and reconcile shifts awaiting review</p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-4">
          {error}
          <button onClick={loadAll} className="ml-3 underline">
            Retry
          </button>
        </div>
      )}

      {closedReport && (
        <section className="space-y-3">
          <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-center justify-between gap-3">
            <p className="text-sm text-green-800">Shift reconciled. Review the Z-report below.</p>
            <button
              onClick={() => setClosedReport(null)}
              className="px-3 py-1.5 border border-green-300 rounded-md text-sm font-medium text-green-800 hover:bg-green-100 shrink-0"
            >
              Dismiss
            </button>
          </div>
          <ShiftReportPanel report={closedReport} onViewTransactions={(s) => setJournalShiftId(s.id)} />
        </section>
      )}

      {canViewAll && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-gray-900">Active Tills</h2>
            {canReconcile && activeTills.some((s) => s.status === 'OPEN') && (
              <button
                onClick={requestEndAllOpenTills}
                disabled={saving}
                className="px-3 py-1.5 border border-red-300 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                End All Open Tills
              </button>
            )}
          </div>
          {activeTills.length === 0 ? (
            <div className="bg-white rounded-lg shadow p-6 text-center text-gray-500 text-sm">
              No tills currently open.
            </div>
          ) : (
            <div className="bg-white rounded-lg shadow divide-y divide-gray-100">
              {activeTills.map((s) => {
                const isInitializing = s.status === 'INITIALIZING';
                return (
                  <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-gray-900">
                        {s.shiftNumber} · {s.user?.name || 'Unknown cashier'}
                      </div>
                      <div className="text-xs text-gray-500">
                        {s.branchName || s.branchId} ·{' '}
                        {isInitializing
                          ? 'Awaiting opening-cash confirmation'
                          : `Opened ${s.openedAt ? new Date(s.openedAt).toLocaleString() : '—'}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-xs ${
                          isInitializing ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700'
                        }`}
                      >
                        {isInitializing ? 'INITIALIZING' : 'OPEN'}
                      </span>
                      {isInitializing && canReopen && (
                        <button
                          onClick={() => handleCancelInitialization(s)}
                          disabled={saving}
                          className="px-2 py-1 border border-red-300 rounded text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      )}
                      {!isInitializing && canReconcile && (
                        <button
                          onClick={() => requestEndShift(s)}
                          disabled={saving}
                          className="px-2 py-1 border border-red-300 rounded text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          End Shift
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {canReconcile && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">Pending Reconciliation</h2>

          <div>
            <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
              Declared — awaiting review ({declaredAwaitingReview.length})
            </h3>
            {declaredAwaitingReview.length === 0 ? (
              <div className="bg-white rounded-lg shadow p-4 text-center text-gray-500 text-sm">
                Nothing declared yet.
              </div>
            ) : (
              <div className="bg-white rounded-lg shadow divide-y divide-gray-100">
                {declaredAwaitingReview.map((s) => (
                  <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-gray-900">
                        {s.shiftNumber} · {s.user?.name || 'Unknown cashier'}
                      </div>
                      <div className="text-xs text-gray-500 flex items-center gap-2 mt-0.5">
                        Ended {s.endedAt ? new Date(s.endedAt).toLocaleString() : '—'}
                        {s.declaration?.variance != null && <VarianceBadge variance={s.declaration.variance} />}
                      </div>
                    </div>
                    <button
                      onClick={() => openReconcileModal(s)}
                      className="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700"
                    >
                      Reconcile
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
              Awaiting declaration ({awaitingDeclaration.length})
            </h3>
            {awaitingDeclaration.length === 0 ? (
              <div className="bg-white rounded-lg shadow p-4 text-center text-gray-500 text-sm">
                Nothing waiting on a cashier's count.
              </div>
            ) : (
              <div className="bg-white rounded-lg shadow divide-y divide-gray-100">
                {awaitingDeclaration.map((s) => (
                  <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm font-medium text-gray-900">
                      {s.shiftNumber} · {s.user?.name || 'Unknown cashier'}
                    </div>
                    <span className="px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-600">
                      Awaiting cashier's count
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {canViewAll && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">Shift History</h2>
          <ShiftsTable shifts={shifts} onView={openHistoryReport} />
        </section>
      )}

      {!canReconcile && !canViewAll && (
        <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
          You don&apos;t have permission to use the cash register.
        </div>
      )}

      <SupervisorApprovalModal
        open={!!endTarget}
        onClose={cancelEndQueue}
        actionType="SHIFT_END"
        target={endTarget ? { shiftId: endTarget.id } : undefined}
        itemLabel={
          endTarget
            ? `Shift ${endTarget.shiftNumber || endTarget.id} · ${endTarget.user?.name || 'Unknown cashier'}${
                endQueue.length > 0 ? ` — ${endQueue.length} more queued after this` : ''
              }`
            : undefined
        }
        onApproved={handleEndApproved}
      />

      <ReconcileModal
        show={!!reconcileTarget}
        onClose={() => setReconcileTarget(null)}
        loading={saving}
        onSubmit={handleReconcile}
        zReport={reconcileTarget?.zReport}
      />

      <AddAdjustmentModal
        show={!!adjustTarget}
        onClose={() => setAdjustTarget(null)}
        loading={saving}
        onSubmit={handleAddAdjustment}
        shiftLabel={adjustTarget?.shift?.shiftNumber || adjustTarget?.shift?.id}
        variance={adjustTarget?.variance}
      />

      {historyReport && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4 max-md:items-end max-md:p-0">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto space-y-2 max-md:max-h-[92dvh] max-md:rounded-t-2xl max-md:bg-surface max-md:p-2">
            <div className="flex justify-end gap-2">
              {canAdjust && historyReport.shift?.status === 'CLOSED' && historyReport.cash?.variance ? (
                <button
                  onClick={() =>
                    setAdjustTarget({ shift: historyReport.shift, variance: historyReport.cash?.variance })
                  }
                  className="px-3 py-1.5 bg-white rounded-md text-sm font-medium text-indigo-700 border border-indigo-300 hover:bg-indigo-50"
                >
                  Add Adjustment
                </button>
              ) : null}
              {canReopen && historyReport.shift?.status === 'CLOSED' && (
                <button
                  onClick={() => handleReopen(historyReport.shift)}
                  className="px-3 py-1.5 bg-white rounded-md text-sm font-medium text-amber-700 border border-amber-300 hover:bg-amber-50"
                >
                  Reopen
                </button>
              )}
              <button
                onClick={() => setHistoryReport(null)}
                className="px-3 py-1.5 bg-white rounded-md text-sm font-medium text-gray-700 hover:bg-gray-100"
              >
                Close
              </button>
            </div>
            <ShiftReportPanel report={historyReport} onViewTransactions={(s) => setJournalShiftId(s.id)} />
          </div>
        </div>
      )}

      {journalShiftId && (
        <ShiftTransactionJournal
          shiftId={journalShiftId}
          onClose={() => setJournalShiftId(null)}
        />
      )}
    </div>
  );
};

export default CashRegisterPage;
