import { useEffect, useState } from 'react';
import { NOTIFY_EVENT } from '../../lib/notify';

// Problems stay until tapped; good news clears itself.
const isProblem = (text) => /error|fail|cannot|can't|unable|not /i.test(text);

const PhoneToast = () => {
  const [message, setMessage] = useState('');

  useEffect(() => {
    const show = (event) => setMessage(event.detail);
    window.addEventListener(NOTIFY_EVENT, show);
    return () => window.removeEventListener(NOTIFY_EVENT, show);
  }, []);

  useEffect(() => {
    if (!message || isProblem(message)) return undefined;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  if (!message) return null;

  return (
    <button
      type="button"
      role="status"
      onClick={() => setMessage('')}
      className="md:hidden fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[70] rounded-xl bg-gray-900 px-4 py-3 text-left text-sm text-white shadow-lg"
    >
      {message}
    </button>
  );
};

export default PhoneToast;
