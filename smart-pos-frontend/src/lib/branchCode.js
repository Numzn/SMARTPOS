// Another business's branch codes are stored with a hidden suffix so they stay unique across businesses
// ("main~017uvki10i"). People only ever see the part they chose ("main").
export const SEPARATOR = '~';
export const displayBranchCode = (code) => (typeof code === 'string' ? code.split(SEPARATOR)[0] : code);
