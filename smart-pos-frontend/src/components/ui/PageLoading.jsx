import { useIsPhone } from '../../hooks/useMediaQuery';

/** Rows the size of a list that is on its way, so nothing moves when it lands. */
export const ListSkeleton = ({ rows = 7, className = 'panel rounded-xl' }) => (
  <div role="status" aria-label="Loading" className={`divide-y divide-gray-100 overflow-hidden ${className}`}>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex h-[3.9rem] items-center gap-3 px-3">
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-gray-200" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-gray-100" />
        </div>
        <div className="h-3.5 w-12 animate-pulse rounded bg-gray-200" />
      </div>
    ))}
  </div>
);

/** The till before its first products: the search row and chips keep their place. */
export const TillSkeleton = () => (
  <div>
    <div className="space-y-2 border-b border-surface-border bg-white px-4 py-2">
      <div className="h-11 animate-pulse rounded-lg bg-gray-100" />
      <div className="h-9 w-3/4 animate-pulse rounded-full bg-gray-100" />
    </div>
    <ListSkeleton className="bg-white" />
  </div>
);

/** The list of tills on its way: one line of words, then a card for each till. */
export const TillListSkeleton = () => (
  <div role="status" aria-label="Loading" className="space-y-3 p-4">
    <div className="h-[4.75rem] animate-pulse rounded-xl bg-gray-200" />
    <div className="h-[8.25rem] animate-pulse rounded-xl bg-gray-200" />
    <div className="h-[8.25rem] animate-pulse rounded-xl bg-gray-200" />
  </div>
);

/** A whole screen with nothing to show yet. */
const PageLoading = () => {
  const phone = useIsPhone();
  if (phone) {
    // Room for the buttons and search row above the list.
    return (
      <div className="space-y-3 pt-3">
        <div className="h-11 animate-pulse rounded-xl bg-gray-200" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-gray-200" />
        <div className="h-11 animate-pulse rounded-xl bg-gray-200" />
        <ListSkeleton />
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
    </div>
  );
};

export default PageLoading;
