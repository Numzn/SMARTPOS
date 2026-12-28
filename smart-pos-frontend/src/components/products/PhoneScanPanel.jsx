import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone } from 'lucide-react';
import { scanApi } from '../../services/scanService';
import { scanLink } from '../../utils/phoneScan';

export const POLL_MS = 1000;

/**
 * Lends a phone to the Products page as its barcode scanner. Shows the QR code,
 * then hands each barcode the phone sends to `onScan`. Closing it, or leaving
 * the page, ends the phone's access.
 */
const PhoneScanPanel = ({ onScan, onClose }) => {
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState('STARTING');
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    let stopped = false;
    let timer = null;
    let id = null;
    let after = 0;

    const poll = async () => {
      try {
        const result = await scanApi.events(id, after);
        if (stopped) return;
        setProblem('');
        setStatus(result.status);
        for (const event of result.events) {
          after = event.seq;
          onScanRef.current(event);
        }
        if (result.status === 'ENDED') return;
      } catch (error) {
        if (stopped) return;
        setProblem('Cannot reach the server. Trying again…');
      }
      timer = setTimeout(poll, POLL_MS);
    };

    setStatus('STARTING');
    setSession(null);
    setProblem('');
    scanApi
      .start()
      .then((started) => {
        id = started.id;
        if (stopped) {
          scanApi.stop(id).catch(() => {});
          return;
        }
        setSession(started);
        setStatus('WAITING');
        poll();
      })
      .catch((error) => {
        if (stopped) return;
        setStatus('FAILED');
        setProblem(error.message || 'Could not start phone scanning.');
      });

    return () => {
      stopped = true;
      clearTimeout(timer);
      if (id) scanApi.stop(id).catch(() => {});
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const over = status === 'ENDED' || status === 'FAILED';

  return (
    <section className="panel" aria-label="Scan with phone">
      <div className="panel-body flex flex-col sm:flex-row gap-4 items-start sm:items-center">
        {status === 'WAITING' && session ? (
          <div className="bg-white p-2 border rounded-md">
            <QRCodeSVG value={scanLink(window.location.origin, session.code)} size={168} title="Code for NUMZ Tap" />
          </div>
        ) : (
          <Smartphone className={`w-8 h-8 ${status === 'CONNECTED' ? 'text-green-600' : 'text-gray-400'}`} />
        )}
        <div className="flex-1 text-sm" role="status">
          <p className="font-semibold text-gray-900">
            {status === 'STARTING' && 'Getting a code…'}
            {status === 'WAITING' && 'Scan this with NUMZ Tap'}
            {status === 'CONNECTED' && 'Phone connected'}
            {status === 'ENDED' && 'Phone scanning has ended'}
            {status === 'FAILED' && 'Phone scanning did not start'}
          </p>
          {status === 'WAITING' && (
            <p className="text-gray-600">
              On the phone, tap <b>Scan for SmartPOS</b> and point the camera at this code. It works once, for 5 minutes.
            </p>
          )}
          {status === 'CONNECTED' && (
            <p className="text-gray-600">Scan a product’s barcode. It opens here, ready for the name and price.</p>
          )}
          {problem && <p className="text-red-600">{problem}</p>}
        </div>
        <div className="flex gap-2">
          {over && (
            <button onClick={retry} className="btn btn-primary">
              Show a new code
            </button>
          )}
          <button onClick={onClose} className="btn btn-secondary">
            {over ? 'Close' : 'Stop'}
          </button>
        </div>
      </div>
    </section>
  );
};

export default PhoneScanPanel;
