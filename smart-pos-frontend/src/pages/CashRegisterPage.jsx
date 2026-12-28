import { notify } from '../lib/notify';
import React, { useState, useEffect, useCallback } from 'react';
import ReconcileModal from '../components/shifts/ReconcileModal';
import AddAdjustmentModal from '../components/shifts/AddAdjustmentModal';
import VarianceBadge from '../components/shifts/VarianceBadge';
import ShiftReportPanel from '../components/shifts/ShiftReportPanel';
import ShiftsTable from '../components/shifts/ShiftsTable';
import ShiftTransactionJournal from '../components/shifts/ShiftTransactionJournal';
import EndShiftSheet, { EndAllSheet } from '../components/shifts/EndShiftSheet';
import SubmitDeclarationModal from '../components/shifts/SubmitDeclarationModal';
import { shiftApi } from '../services/shiftService';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../contexts/AuthContext';
import { useBackToClose } from '../hooks/useBackToClose';
import { forgetTill, recall, useKeptState } from '../lib/screenCache';
import { shiftStatus } from '../lib/shiftReport';
import { at, refusal, since } from '../lib/tillWords';
import PageLoading from '../components/ui/PageLoading';
import { SHEET_OVERLAY } from '../components/ui/Modal';

/** One shift in a list: whose it is, then the till and a time, with what can be done about it on the right. */
const ShiftRow = ({ shift, detail, children }) => (
  <div className="p-4 flex flex-wrap items-center justify-between gap-3">
    <div className="min-w-0">
      <div className="text-sm font-medium text-gray-900">
        {shift.shiftNumber} · {shift.cashier?.name || 'Unknown cashier'}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        {[shift.till?.name, detail].filter(Boolean).join(' · ')}
        {shift.declaration?.variance != null && <VarianceBadge variance={shift.declaration.variance} />}
      </div>
    </div>
    <div className="flex items-center gap-2">{children}</div>
  </div>
);

const RowList = ({ empty, children }) =>
  React.Children.count(children) === 0 ? (
    <div className="bg-white rounded-lg shadow p-4 text-center text-gray-500 text-sm">{empty}</div>
  ) : (
    <div className="bg-white rounded-lg shadow divide-y divide-gray-100">{children}</div>
  );

/**
 * The back office's view of every till: who is on each now, the ended shifts
 * still to be counted or checked, and the finished ones. It does not start
 * shifts (Sell does), but any shift can be finished from here. What this person
 * may do about each one is the server's answer (`shift.you`, lib/tillTurn.js on
 * the backend), so no button here is one that would be refused.
 */
const CashRegisterPage = () => {
  const { canAccess } = usePermissions();
  const { user } = useAuth();
  const canReconcile = canAccess.reconcileShift; // end, count and check shifts
  const canViewAll = canAccess.viewAllShifts; // full store-wide shift list
  const canSeeTills = canViewAll || canReconcile;
  const canReopen = canAccess.reopenShift; // also gates cancelling a stuck INITIALIZING shift
  const canAdjust = canAccess.adjustShift;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Decided on arrival: on a first visit, one list landing must not show the others as empty.
  const [remembered] = useState(() =>
    Boolean(
      (!canViewAll || recall('cash:shifts')) &&
        (!canSeeTills || recall('cash:tills')) &&
        (!canReconcile || recall('cash:pending'))
    )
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

  const [endTarget, setEndTarget] = useState(null); // the shift being ended
  const [endingAll, setEndingAll] = useState(false);
  const [countTarget, setCountTarget] = useState(null); // the ended shift being counted
  // What just happened, in a line at the top of the page.
  const [notice, setNotice] = useState('');

  const loadPendingQueue = useCallback(async () => {
    if (!canReconcile) return;
    setPendingQueue(await shiftApi.fetchPendingReconciliation());
  }, [canReconcile]);

  const loadActiveTills = useCallback(async () => {
    if (canViewAll) {
      setActiveTills(await shiftApi.fetchActiveTills());
    } else if (canSeeTills) {
      // The full list is for those who may see every shift. This one says the same about running tills.
      const tills = await shiftApi.fetchTills();
      setActiveTills(tills.filter((t) => t.shift).map((t) => ({ ...t.shift, status: 'OPEN' })));
    }
  }, [canViewAll, canSeeTills]);

  const loadHistory = useCallback(async () => {
    if (!canViewAll) return;
    setShifts(await shiftApi.fetchShifts());
  }, [canViewAll]);

  const reload = useCallback(
    () => Promise.all([loadPendingQueue(), loadActiveTills(), loadHistory()]),
    [loadPendingQueue, loadActiveTills, loadHistory]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await reload();
    } catch (err) {
      setError(refusal(err, 'Failed to load cash register'));
    } finally {
      setLoading(false);
    }
  }, [reload]);

  /** After something here changed a shift. The page stays as it is, with whatever is open on it. */
  const reloadQuietly = () => reload().catch((err) => setError(refusal(err, 'Failed to load cash register')));

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runAction = async (fn, failureMessage) => {
    setSaving(true);
    // The till must not come back showing a shift as it was before this.
    forgetTill();
    try {
      await fn();
    } catch (err) {
      notify(`${failureMessage}: ${refusal(err, 'something went wrong')}`);
    }
    // After a refusal too: it usually means the lists here were out of date.
    await reloadQuietly();
    setSaving(false);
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
      const { shift } = reconcileTarget;
      await shiftApi.closeShift(shift.id, { notes });
      setReconcileTarget(null);
      setNotice('');
      try {
        setClosedReport(await shiftApi.fetchShiftReport(shift.id));
      } catch {
        // Closed all the same: only its report could not be shown just now.
        setClosedReport(null);
        setNotice(`${shift.shiftNumber} is closed. Its Z-report is in Shift History.`);
      }
    }, 'The shift was not closed');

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
    if (!window.confirm(`Reopen shift ${shift.shiftNumber || shift.id}? It goes back to the shifts to check.`)) return;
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
        `Cancel the stuck shift ${shift.shiftNumber} for ${shift.cashier?.name || 'this cashier'}? They'll get a fresh opening-cash prompt next time they open the till.`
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

  const toCount = pendingQueue.filter((s) => !s.hasDeclaration);
  const toCheck = pendingQueue.filter((s) => s.hasDeclaration);
  const canEnd = activeTills.filter((s) => s.you?.end);

  return (
    <div className="space-y-6 p-4 sm:p-6 max-md:p-0">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 max-md:hidden">Cash Register</h1>
        <p className="text-gray-600 max-md:hidden">See who is on each till, and finish the shifts that have ended</p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-4">
          {error}
          <button onClick={loadAll} className="ml-3 underline">
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-center justify-between gap-3">
          <p role="status" className="text-sm text-green-800">
            {notice}
          </p>
          <button
            onClick={() => setNotice('')}
            className="px-3 py-1.5 border border-green-300 rounded-md text-sm font-medium text-green-800 hover:bg-green-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {closedReport && (
        <section className="space-y-3">
          <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-center justify-between gap-3">
            <p className="text-sm text-green-800">Shift closed. Its Z-report is below.</p>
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

      {canSeeTills && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-gray-900">Active Tills</h2>
            {canEnd.length > 1 && (
              <button
                onClick={() => setEndingAll(true)}
                disabled={saving}
                className="px-3 py-1.5 border border-red-300 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                End All Open Tills
              </button>
            )}
          </div>
          <RowList empty="Nobody is on a till right now.">
            {activeTills.map((s) => {
              const status = shiftStatus(s.status);
              const stuck = s.status === 'INITIALIZING';
              return (
                <ShiftRow
                  key={s.id}
                  shift={s}
                  detail={stuck ? 'Waiting for the opening cash' : since(s.cashierSince || s.openedAt)}
                >
                  <span className={`px-2 py-0.5 rounded text-xs font-medium ${status.classes}`}>{status.label}</span>
                  {stuck && canReopen && (
                    <button
                      onClick={() => handleCancelInitialization(s)}
                      disabled={saving}
                      className="px-3 py-1.5 border border-red-300 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                  {s.you?.end && (
                    <button
                      onClick={() => setEndTarget(s)}
                      disabled={saving}
                      className="px-3 py-1.5 border border-red-300 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      End shift
                    </button>
                  )}
                </ShiftRow>
              );
            })}
          </RowList>
        </section>
      )}

      {canReconcile && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">Shifts to Finish</h2>

          <div>
            <h3 className="text-sm font-medium text-gray-500 mb-2">To count ({toCount.length})</h3>
            <RowList empty="Every ended shift has been counted.">
              {toCount.map((s) => (
                <ShiftRow key={s.id} shift={s} detail={s.endedAt && `ended ${at(s.endedAt)}`}>
                  {s.you?.count ? (
                    <button
                      onClick={() => setCountTarget(s)}
                      className="px-3 py-2 border border-gray-300 bg-white rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                      Count
                    </button>
                  ) : (
                    <span className="text-xs text-gray-500">Waiting for {s.cashier?.name || 'the cashier'}</span>
                  )}
                </ShiftRow>
              ))}
            </RowList>
          </div>

          <div>
            <h3 className="text-sm font-medium text-gray-500 mb-2">To check ({toCheck.length})</h3>
            <RowList empty="Nothing to check.">
              {toCheck.map((s) => (
                <ShiftRow key={s.id} shift={s} detail={s.endedAt && `ended ${at(s.endedAt)}`}>
                  {s.you?.check ? (
                    <button
                      onClick={() => openReconcileModal(s)}
                      className="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700"
                    >
                      Check
                    </button>
                  ) : (
                    <span className="text-xs text-gray-500">Somebody else has to check this one</span>
                  )}
                </ShiftRow>
              ))}
            </RowList>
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

      <EndShiftSheet
        shift={endTarget}
        onEnded={reloadQuietly}
        onClose={(text) => {
          setEndTarget(null);
          if (!text) return;
          setNotice(text);
          reloadQuietly();
        }}
      />

      <EndAllSheet
        shifts={endingAll ? canEnd : null}
        onEnded={reloadQuietly}
        onClose={(text) => {
          setEndingAll(false);
          if (text) setNotice(text);
        }}
      />

      <SubmitDeclarationModal
        shift={
          countTarget && {
            id: countTarget.id,
            tillName: countTarget.till?.name,
            countingFor: countTarget.cashier?.id === user?.id ? undefined : countTarget.cashier?.name,
          }
        }
        onClose={() => setCountTarget(null)}
        onCounted={() => {
          setNotice(`The cash of ${countTarget.shiftNumber} is counted. The count is waiting to be checked.`);
          setCountTarget(null);
          reloadQuietly();
        }}
      />

      <ReconcileModal
        show={!!reconcileTarget}
        onClose={() => setReconcileTarget(null)}
        loading={saving}
        onSubmit={handleReconcile}
        zReport={reconcileTarget?.zReport}
        alone={reconcileTarget?.shift.you?.check === 'OWNER_ALONE'}
      />

      {historyReport && (
        <div className={`fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4 ${SHEET_OVERLAY}`}>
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

      {/* After the report it is opened from, so that it lies on top of it. */}
      <AddAdjustmentModal
        show={!!adjustTarget}
        onClose={() => setAdjustTarget(null)}
        loading={saving}
        onSubmit={handleAddAdjustment}
        shiftLabel={adjustTarget?.shift?.shiftNumber || adjustTarget?.shift?.id}
        variance={adjustTarget?.variance}
      />
    </div>
  );
};

export default CashRegisterPage;
