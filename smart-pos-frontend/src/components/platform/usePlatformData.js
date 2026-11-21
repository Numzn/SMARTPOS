import { useCallback, useEffect, useRef, useState } from 'react';
import { readError } from '../../lib/platformApi';

/** Small fetch hook: { data, error, loading, reload }. Ignores stale responses. */
export function usePlatformData(fetcher, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const data = await fetcher();
      if (mine === seq.current) setState({ data, error: '', loading: false });
    } catch (e) {
      if (mine === seq.current) setState({ data: null, error: readError(e, 'Could not load this page.').message, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    load();
    return () => {
      seq.current += 1;
    };
  }, [load]);

  return { ...state, reload: load };
}

export const fmtDate = (v) => (v ? new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
