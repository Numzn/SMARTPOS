import { describe, it, expect } from 'vitest';
import { cardTable } from './cardTable';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tables as cards on a phone', () => {
  it('gives each cell its column heading, including rows added later', async () => {
    document.body.innerHTML = `<table><thead><tr><th>Name</th><th>Phone</th></tr></thead>
      <tbody><tr><td colspan="2">Loading…</td></tr></tbody></table>`;
    const table = document.querySelector('table');
    const stop = cardTable(table);
    expect(table.querySelector('td').dataset.label).toBe('');

    table.querySelector('tbody').innerHTML = '<tr><td>Chanda</td><td>097</td></tr>';
    await tick();
    expect([...table.querySelectorAll('td')].map((td) => td.dataset.label)).toEqual(['Name', 'Phone']);
    stop();
  });
});
