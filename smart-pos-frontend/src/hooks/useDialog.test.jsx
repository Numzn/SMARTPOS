import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Modal from '../components/ui/Modal';

afterEach(cleanup);

function Form({ onClosed }) {
  const [name, setName] = useState('');
  return (
    // A new onClose on every render, as most dialogs in the app pass.
    <Modal open title="Form" onClose={() => onClosed(name)}>
      <input aria-label="name" value={name} onChange={(e) => setName(e.target.value)} />
    </Modal>
  );
}

describe('dialog focus', () => {
  it('stays in the field while the user types', () => {
    render(<Form onClosed={() => {}} />);
    const input = screen.getByLabelText('name');
    input.focus();
    fireEvent.change(input, { target: { value: 'F' } });
    fireEvent.change(input, { target: { value: 'Fl' } });
    expect(document.activeElement).toBe(input);
  });

  it('closes on Escape with the latest handler', () => {
    const onClosed = vi.fn();
    render(<Form onClosed={onClosed} />);
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Flour' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClosed).toHaveBeenCalledWith('Flour');
  });
});
