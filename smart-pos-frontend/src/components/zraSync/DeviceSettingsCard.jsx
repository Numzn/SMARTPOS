import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { zraDeviceApi } from '../../api/zraDeviceApi';
import { TextField } from '../ui/Field';
import { announceZraStatusChanged } from '../../hooks/useZraStatus';

const problemOf = (err, fallback) => err?.data?.error || err?.message || fallback;
const BLANK = { baseUrl: '', basePath: '', username: '', password: '', tpin: '', bhfId: '000', dvcSrlNo: '', enabled: true };

/**
 * This business's own ZRA tax device (VSDC): the address, login, tax number, branch and device serial
 * ZRA issued to it. Each business has its own; the original business keeps the server's settings.
 */
export default function DeviceSettingsCard({ onChanged }) {
  const [info, setInfo] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const adopt = (data) => {
    setInfo(data);
    if (data.settings) {
      const { baseUrl, basePath, username, tpin, bhfId, dvcSrlNo, enabled } = data.settings;
      setForm({ baseUrl, basePath, username, password: '', tpin, bhfId, dvcSrlNo, enabled });
    }
  };

  useEffect(() => {
    zraDeviceApi.get().then(adopt).catch((err) => setProblem(problemOf(err, 'Could not load the tax device settings.')));
  }, []);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setProblem('');
    setMessage('');
    setTestResult(null);
    try {
      const { settings } = await zraDeviceApi.save(form);
      adopt({ ...info, configured: true, settings });
      setMessage('Saved. Test the connection, then initialise the device below.');
      onChanged?.();
      announceZraStatusChanged();
    } catch (err) {
      setErrors(err?.data?.details || {});
      setProblem(problemOf(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setProblem('');
    setMessage('');
    try {
      setTestResult(await zraDeviceApi.test());
      zraDeviceApi.get().then(adopt).catch(() => {});
    } catch (err) {
      setProblem(problemOf(err, 'Could not test the connection.'));
    } finally {
      setBusy(false);
    }
  };

  if (!info && !problem) return <div className="panel"><div className="panel-body text-sm text-gray-500" role="status">Loading…</div></div>;

  const header = (
    <div className="panel-header flex items-center gap-2">
      <KeyRound className="w-4 h-4 text-gray-500" strokeWidth={1.5} />
      <h3 className="text-sm font-semibold text-gray-900">Your ZRA tax device</h3>
    </div>
  );

  const result = testResult && (
    <p role="status" className={`text-sm ${testResult.ok ? 'text-green-700' : 'text-red-600'}`}>{testResult.message}</p>
  );

  if (info?.managedByServer) {
    return (
      <div className="panel">
        {header}
        <div className="panel-body space-y-3">
          <p className="text-sm text-gray-600">
            This business uses the tax device set up on the server, so its details are not changed here. You can still check that it answers.
          </p>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={test}>Test connection</button>
          {result}
          {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
        </div>
      </div>
    );
  }

  const last = info?.settings;
  return (
    <form className="panel" onSubmit={save}>
      {header}
      <div className="panel-body space-y-4">
        {info && !info.configured && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-md p-3 text-sm text-yellow-800">
            Your tax device is not set up yet, so sales cannot be sent to ZRA. Enter the details ZRA gave you for your own device.
          </div>
        )}
        <p className="text-sm text-gray-600">
          These come from ZRA&apos;s Smart Invoice portal, under Device Management. Each business has its own tax number, branch and device serial.
        </p>
        {message && <div role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-md p-3 text-sm">{message}</div>}
        {problem && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-md p-3 text-sm">{problem}</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <TextField label="Device address" required value={form.baseUrl} onChange={set('baseUrl')} error={errors.baseUrl} hint="Where your VSDC runs, for example http://192.168.1.20:8080" />
          <TextField label="Device path" value={form.basePath} onChange={set('basePath')} error={errors.basePath} hint="Only if your VSDC has one, for example zrasandboxvsdc" />
          <TextField label="Tax number (TPIN)" required inputMode="numeric" maxLength={10} value={form.tpin} onChange={set('tpin')} error={errors.tpin} hint="10 digits" />
          <TextField label="Branch id" required value={form.bhfId} onChange={set('bhfId')} error={errors.bhfId} hint="Usually 000 for a head office" />
          <TextField label="Device serial number" required value={form.dvcSrlNo} onChange={set('dvcSrlNo')} error={errors.dvcSrlNo} />
          <TextField label="Device username" required autoComplete="off" value={form.username} onChange={set('username')} error={errors.username} />
          <TextField
            label="Device password"
            type="password"
            autoComplete="new-password"
            required={!last}
            value={form.password}
            onChange={set('password')}
            error={errors.password}
            hint={last?.passwordSet ? 'A password is saved. Leave this empty to keep it.' : undefined}
          />
          <label className="flex items-center gap-2 text-sm text-gray-700 mt-6">
            <input type="checkbox" checked={form.enabled} onChange={set('enabled')} />
            Send this business&apos;s sales to ZRA
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
          {last && <button type="button" className="btn btn-secondary" disabled={busy} onClick={test}>Test connection</button>}
          {last?.lastCheckAt && !testResult && (
            <span className="text-xs text-gray-500">
              Last test {new Date(last.lastCheckAt).toLocaleString()}: {last.lastCheckOk ? 'passed' : 'failed'}
            </span>
          )}
        </div>
        {result}
      </div>
    </form>
  );
}
