/**
 * Ref for a table that stacks into cards on a phone (see `.phone-cards` in index.css):
 * each cell is given its column's heading, to show beside the value.
 */
export function cardTable(table) {
  const label = () => {
    const headings = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    for (const row of table.querySelectorAll('tbody tr')) {
      [...row.children].forEach((cell, i) => {
        // A cell spanning the table is a message or a detail panel, not a value.
        const heading = cell.colSpan > 1 ? '' : headings[i] || '';
        if (cell.dataset.label !== heading) cell.dataset.label = heading;
      });
    }
  };
  label();
  const watch = new MutationObserver(label);
  watch.observe(table, { childList: true, subtree: true });
  return () => watch.disconnect();
}
