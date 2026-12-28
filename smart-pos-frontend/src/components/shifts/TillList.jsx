import { since, whyNoTill } from '../../lib/tillWords';

const Pill = ({ free }) => (
  <span
    className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${
      free ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'
    }`}
  >
    {free ? 'Free' : 'In use'}
  </span>
);

/**
 * Sell, for somebody who is on no till and has other work to do: every till,
 * who is on it, and since when. Looking takes nothing; only "Start selling"
 * leads to one, and it is theirs once the opening cash is confirmed.
 */
const TillList = ({ tills, lastTurn, canStart, onStart, onEnd, error, children }) => {
  const severalRegisters = new Set(tills.map((t) => t.registerName)).size > 1;

  return (
    <div className="space-y-3">
      <section className="panel rounded-xl p-4">
        <h2 className="text-base font-semibold text-gray-900">You&apos;re not on a till</h2>
        {lastTurn && <p className="mt-0.5 text-sm text-gray-700">{whyNoTill(lastTurn)}</p>}
        <p className="mt-0.5 text-sm text-gray-500">
          {canStart
            ? 'You can look around. Nothing here takes a till.'
            : 'You can see the tills here. Your role does not sell on one.'}
        </p>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {children}

      {tills.length === 0 && (
        <section className="panel rounded-xl p-4 text-sm text-gray-500">
          No tills are set up for this branch yet.
        </section>
      )}

      {tills.map((till) => (
        <section key={till.id} aria-label={till.name} className="panel space-y-3 rounded-xl p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-gray-900">{till.name}</h3>
              <p className="text-sm text-gray-500">
                {till.shift
                  ? `${till.shift.cashier?.name || 'Somebody'}, ${since(till.shift.cashierSince)}${
                      severalRegisters ? ` · ${till.registerName}` : ''
                    }`
                  : till.registerName}
              </p>
            </div>
            <Pill free={!till.shift} />
          </div>
          {!till.shift && canStart && (
            <button type="button" onClick={() => onStart(till)} className="btn-primary w-full py-2.5">
              Start selling on {till.name}
            </button>
          )}
          {till.shift?.you.end && (
            <button
              type="button"
              onClick={() => onEnd(till.shift)}
              className="btn w-full border-red-300 bg-white py-2.5 text-red-700 hover:bg-red-50"
            >
              End this shift
            </button>
          )}
        </section>
      ))}
    </div>
  );
};

export default TillList;
