import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const shiftApi = { endShift: vi.fn(), submitDeclaration: vi.fn(), closeShift: vi.fn() };
const till = { fetchApprovers: vi.fn(), requestApproval: vi.fn() };
let permissions;
vi.mock('../../services/shiftService', () => ({ shiftApi }));
vi.mock('../../api/cashierApi', () => till);
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', permissions } }) }));
const { default: EndShiftSheet, EndAllSheet } = await import('./EndShiftSheet');

const shift = (end, over = {}) => ({
  id: 's2',
  shiftNumber: 'SHIFT-000014',
  till: { name: 'Till 2' },
  cashier: { id: 'mary', name: 'Mary Banda' },
  cashierSince: new Date().toISOString(),
  you: { mine: false, end },
  ...over,
});
const mine = (end) => shift(end, { cashier: { id: 'me', name: 'Me' }, you: { mine: true, end } });
const refused = (code, error) => Object.assign(new Error(error), { status: 403, data: { code, error } });

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const PIN = /^Your PIN or password/;
const COUNT = /^Cash counted in the drawer/;

let onEnded;
let onClose;
const open = (s) => render(<EndShiftSheet shift={s} onEnded={onEnded} onClose={onClose} />);

beforeEach(() => {
  [...Object.values(shiftApi), ...Object.values(till)].forEach((f) => f.mockReset());
  permissions = ['shifts:operate', 'shifts:reconcile', 'shifts:viewVariance'];
  onEnded = vi.fn();
  onClose = vi.fn();
  shiftApi.endShift.mockResolvedValue({ zNumber: 'Z-000184', endMode: 'LEFT_SHIFT' });
  shiftApi.submitDeclaration.mockResolvedValue({});
  till.fetchApprovers.mockResolvedValue({ approvers: [{ id: 'boss', name: 'Boss', role: 'MANAGER' }] });
  till.requestApproval.mockResolvedValue({ approvalId: 'a1' });
});

describe('ending a shift somebody left (S4)', () => {
  it('takes a reason and your own PIN, and nobody else', async () => {
    open(shift('LEFT_SHIFT'));
    expect(screen.getByRole('dialog', { name: "End Mary Banda's shift" })).toHaveTextContent(/SHIFT-000014 · Till 2 · since/);
    type(PIN, '482913');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shiftApi.endShift).toHaveBeenCalledWith('s2', { credential: '482913', reason: 'Left without closing' });
    expect(till.fetchApprovers).not.toHaveBeenCalled();
    expect(onEnded).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith("Mary Banda's shift is ended (Z-000184). The cash still has to be counted.");
    expect(shiftApi.submitDeclaration).not.toHaveBeenCalled();
  });

  it('can take the count at the same time, and leaves the check for later (S5)', async () => {
    open(shift('LEFT_SHIFT'));
    type(COUNT, '1250');
    type(PIN, '482913');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shiftApi.submitDeclaration).toHaveBeenCalledWith('s2', { declaredTotal: 1250 });
    expect(shiftApi.closeShift).not.toHaveBeenCalled();
    expect(onClose.mock.calls[0][0]).toMatch(/ended and counted .*waiting to be checked/);
  });

  it('asks for the words when the reason is something else', async () => {
    open(shift('LEFT_SHIFT'));
    type(/^Why are you ending it/, 'Something else');
    type(PIN, '482913');
    press('End shift');
    expect(await screen.findByText("Say why you're ending it")).toBeInTheDocument();
    expect(shiftApi.endShift).not.toHaveBeenCalled();
    type(/^Say why/, 'Power cut');
    press('End shift');
    await waitFor(() => expect(shiftApi.endShift).toHaveBeenCalledWith('s2', { credential: '482913', reason: 'Power cut' }));
  });

  it('a wrong PIN is asked for again, with everything else kept', async () => {
    shiftApi.endShift.mockRejectedValueOnce(refused('WRONG_CREDENTIAL', 'That PIN or password is not right.'));
    open(shift('LEFT_SHIFT'));
    type(COUNT, '1250');
    type(PIN, '111111');
    press('End shift');
    expect(await screen.findByText('That PIN or password is not right.')).toBeInTheDocument();
    expect(screen.getByLabelText(PIN)).toHaveValue('');
    expect(screen.getByLabelText(COUNT)).toHaveValue(1250);
    expect(onClose).not.toHaveBeenCalled();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('when the count does not get through, says the shift is ended and asks only for the count again', async () => {
    shiftApi.submitDeclaration.mockRejectedValueOnce(new Error('Failed to fetch'));
    open(shift('LEFT_SHIFT'));
    type(COUNT, '1250');
    type(PIN, '482913');
    press('End shift');
    const dialog = await screen.findByRole('dialog', { name: 'Count the cash for Mary Banda' });
    expect(await within(dialog).findByText('The shift is ended, but the count was not saved. Failed to fetch')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Counted cash/)).toHaveValue(1250);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save count' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shiftApi.endShift).toHaveBeenCalledTimes(1);
    expect(shiftApi.submitDeclaration).toHaveBeenCalledTimes(2);
  });

  it('says so when somebody else has just ended it', async () => {
    shiftApi.endShift.mockRejectedValueOnce(refused('SHIFT_NOT_OPEN', 'Cannot end a shift with status PENDING_RECONCILIATION'));
    open(shift('LEFT_SHIFT'));
    type(PIN, '482913');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("Mary Banda's shift had already been ended."));
    expect(onEnded).toHaveBeenCalled();
  });
});

describe('the owner, working alone (S3)', () => {
  beforeEach(() => {
    shiftApi.endShift.mockResolvedValue({ zNumber: 'Z-000185', endMode: 'OWNER_ALONE' });
  });

  it('ends, counts and checks their own shift in one go, and is told how the cash came out', async () => {
    shiftApi.closeShift.mockResolvedValue({ variance: -5 });
    open(mine('OWNER_ALONE'));
    const dialog = screen.getByRole('dialog', { name: 'End your shift' });
    expect(dialog).toHaveTextContent('The Z-report will say that one person did it.');
    expect(within(dialog).queryByLabelText(/^Why are you ending it/)).toBeNull();
    type(COUNT, '842.5');
    type(PIN, 'my password');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shiftApi.endShift).toHaveBeenCalledWith('s2', { credential: 'my password', reason: undefined });
    expect(shiftApi.submitDeclaration).toHaveBeenCalledWith('s2', { declaredTotal: 842.5 });
    expect(shiftApi.closeShift).toHaveBeenCalledWith('s2', {});
    expect(onClose).toHaveBeenCalledWith('Your shift is ended, counted and checked (Z-000185). The cash is K5.00 short.');
  });

  it('can count later', async () => {
    open(mine('OWNER_ALONE'));
    type(PIN, 'my password');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalledWith('Your shift is ended (Z-000185). The cash still has to be counted.'));
    expect(shiftApi.closeShift).not.toHaveBeenCalled();
  });

  it('says what is left when only the check fails', async () => {
    shiftApi.closeShift.mockRejectedValue(new Error('Failed to fetch'));
    open(mine('OWNER_ALONE'));
    type(COUNT, '842.5');
    type(PIN, 'my password');
    press('End shift');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onClose.mock.calls[0][0]).toMatch(/ended and counted .*not checked: Failed to fetch\. You can check it in Cash Register\./);
  });

  it('may still have somebody else sign it off, who then has to check it', async () => {
    shiftApi.endShift.mockResolvedValue({ zNumber: 'Z-000185', endMode: 'SECOND_PERSON' });
    open(mine('OWNER_ALONE'));
    press('Have somebody else sign it off');
    type('Supervisor', 'boss');
    fireEvent.change(await screen.findByPlaceholderText('••••'), { target: { value: '4321' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    press('Approve');
    const dialog = await screen.findByRole('dialog', { name: 'Count the cash' });
    expect(shiftApi.endShift).toHaveBeenCalledWith('s2', { approvalId: 'a1' });
    fireEvent.change(within(dialog).getByLabelText(/^Counted cash/), { target: { value: '100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save count' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shiftApi.closeShift).not.toHaveBeenCalled();
  });
});

describe('everybody else needs a second person', () => {
  const signOff = async () => {
    await screen.findByRole('option', { name: 'Boss (MANAGER)' });
    fireEvent.change(screen.getByPlaceholderText('••••'), { target: { value: '4321' } });
    press('Approve');
  };
  beforeEach(() => {
    permissions = ['shifts:operate'];
    shiftApi.endShift.mockResolvedValue({ zNumber: 'Z-000186', endMode: 'SECOND_PERSON' });
  });

  it('S6: the count can wait without being lost', async () => {
    open(mine('SECOND_PERSON'));
    await signOff();
    await screen.findByRole('dialog', { name: 'Count the cash' });
    expect(onEnded).toHaveBeenCalled(); // the till behind is already closed
    press('Count later');
    expect(onClose).toHaveBeenCalledWith('Your shift is ended (Z-000186). The cash still has to be counted.');
    expect(shiftApi.submitDeclaration).not.toHaveBeenCalled();
  });

  it('a refusal is shown where the PIN was typed, and the shift is left as it was', async () => {
    shiftApi.endShift.mockRejectedValueOnce(refused('SALE_IN_PROGRESS', 'A sale on this till is still going through.'));
    open(mine('SECOND_PERSON'));
    await signOff();
    expect(await screen.findByText('A sale on this till is still going through.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('is told plainly when there is nobody who could sign', async () => {
    till.fetchApprovers.mockResolvedValue({ approvers: [] });
    open(mine('SECOND_PERSON'));
    expect(await screen.findByText(/Nobody else here can sign this off/)).toBeInTheDocument();
  });

  it('people without a PIN cannot be picked, and with nobody left who can sign there is another way', async () => {
    till.fetchApprovers.mockResolvedValue({
      approvers: [{ id: 'grace', name: 'Grace', role: 'ADMIN', hasPin: false }, { id: 'boss', name: 'Boss', role: 'MANAGER', hasPin: true }],
    });
    const { unmount } = open(mine('SECOND_PERSON'));
    expect(await screen.findByRole('option', { name: 'Grace (ADMIN), no PIN yet' })).toBeDisabled();
    expect(screen.getByLabelText('Supervisor')).toHaveValue('boss'); // the only one who can
    expect(screen.queryByText(/has a PIN yet/)).toBeNull();
    unmount();

    till.fetchApprovers.mockResolvedValue({ approvers: [{ id: 'grace', name: 'Grace', role: 'ADMIN', hasPin: false }] });
    open(mine('SECOND_PERSON'));
    expect(await screen.findByText(/^Nobody who could sign this off has a PIN yet\..*from their own device: Sell/)).toBeInTheDocument();
  });

  it('whoever worked it earlier but is not on it now is not asked to count it', async () => {
    permissions = ['shifts:operate', 'shifts:reconcile'];
    open(shift('SECOND_PERSON'));
    await signOff();
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("Mary Banda's shift is ended (Z-000186). The cash still has to be counted."));
  });
});

describe('ending every open till at once', () => {
  const list = () => [
    shift('LEFT_SHIFT', { id: 'a', till: { name: 'Till 1' } }),
    shift('LEFT_SHIFT', { id: 'b', till: { name: 'Till 2' } }),
    shift('SECOND_PERSON', { id: 'c', till: { name: 'Till 3' }, cashier: { id: 'me', name: 'Me' } }),
  ];
  const openAll = (shifts) => render(<EndAllSheet shifts={shifts} onEnded={onEnded} onClose={onClose} />);

  it('ends each on one PIN, and says which needs somebody else', async () => {
    openAll(list());
    expect(screen.getByRole('dialog', { name: 'End 2 shifts' })).toHaveTextContent('Till 3 (Me) needs somebody else');
    type(PIN, '482913');
    press('End shifts');
    await waitFor(() => expect(onClose).toHaveBeenCalledWith('2 shifts are ended. The cash still has to be counted.'));
    expect(shiftApi.endShift.mock.calls.map(([id, body]) => [id, body.reason])).toEqual([['a', 'Closing for the day'], ['b', 'Closing for the day']]);
  });

  it('a wrong PIN is tried once, not once for every till', async () => {
    shiftApi.endShift.mockRejectedValue(refused('WRONG_CREDENTIAL', 'That PIN or password is not right.'));
    openAll(list());
    type(PIN, '111111');
    press('End shifts');
    expect(await screen.findByText('That PIN or password is not right.')).toBeInTheDocument();
    expect(shiftApi.endShift).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('one that cannot be ended yet does not hold the others up', async () => {
    shiftApi.endShift.mockRejectedValueOnce(refused('SALE_IN_PROGRESS', 'A sale on this till is still going through.'));
    openAll(list());
    type(PIN, '482913');
    press('End shifts');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onClose.mock.calls[0][0]).toBe(
      '1 shift is ended. The cash still has to be counted. Not ended: Till 1 (Mary Banda): A sale on this till is still going through.'
    );
  });
});
