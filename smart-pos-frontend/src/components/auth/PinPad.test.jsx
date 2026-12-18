import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PinPad from './PinPad';

const press = (...digits) => digits.forEach((d) => fireEvent.click(screen.getByRole('button', { name: d })));

describe('PinPad', () => {
  it('fires onComplete once, with the six digits, from the keys', () => {
    const onComplete = vi.fn();
    render(<PinPad onComplete={onComplete} />);
    press('4', '8', '1', '5', '1');
    expect(onComplete).not.toHaveBeenCalled();
    press('6');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('481516');
  });

  it('delete removes the last digit, so a slip does not send a wrong PIN', () => {
    const onComplete = vi.fn();
    render(<PinPad onComplete={onComplete} />);
    press('1', '2', '3', '4', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Delete last digit' }));
    press('9');
    expect(onComplete).not.toHaveBeenCalled();
    press('7');
    expect(onComplete).toHaveBeenCalledWith('123497');
  });

  it('accepts typing and pasting (not only taps), keeping digits only', () => {
    const onComplete = vi.fn();
    render(<PinPad onComplete={onComplete} />);
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '48-15 16x99' } });
    expect(onComplete).toHaveBeenCalledWith('481516');
  });

  it('clears when resetKey changes, and can be used again', () => {
    const onComplete = vi.fn();
    const { rerender } = render(<PinPad onComplete={onComplete} resetKey={0} />);
    press('1', '1', '2', '2', '3', '3');
    expect(onComplete).toHaveBeenCalledTimes(1);
    rerender(<PinPad onComplete={onComplete} resetKey={1} />);
    expect(screen.getByLabelText('PIN')).toHaveValue('');
    press('4', '4', '5', '5', '6', '6');
    expect(onComplete).toHaveBeenCalledTimes(2);
  });

  it('does nothing while disabled', () => {
    const onComplete = vi.fn();
    render(<PinPad onComplete={onComplete} disabled />);
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '123456' } });
    expect(onComplete).not.toHaveBeenCalled();
  });
});
