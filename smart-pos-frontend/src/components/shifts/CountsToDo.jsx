import { useState } from 'react';
import SubmitDeclarationModal from './SubmitDeclarationModal';
import { at } from '../../lib/tillWords';

/**
 * Ended shifts whose cash this person still has to count, on whichever till
 * screen they are looking at. Nothing waits on it: they can sell and count later.
 */
const CountsToDo = ({ counts, onCounted }) => {
  const [counting, setCounting] = useState(null);

  return (
    <>
      {counts.map((c) => (
        <section
          key={c.shiftId}
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4"
        >
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-gray-900">
              Count the cash from {c.tillName || c.shiftNumber}
            </h3>
            <p className="text-sm text-gray-600">
              {c.endedBy ? `${c.endedBy} ended your shift ${at(c.endedAt)}.` : `Your shift ended ${at(c.endedAt)}.`}
            </p>
          </div>
          <button type="button" onClick={() => setCounting(c)} className="btn-secondary shrink-0">
            Count now
          </button>
        </section>
      ))}
      <SubmitDeclarationModal
        shift={counting && { id: counting.shiftId, tillName: counting.tillName }}
        onClose={() => {
          setCounting(null);
          // It may have been counted by somebody else meanwhile.
          onCounted();
        }}
        onCounted={() => {
          setCounting(null);
          onCounted();
        }}
      />
    </>
  );
};

export default CountsToDo;
