import { describe, it, expect } from 'vitest';
import { displayBranchCode } from './branchCode';

describe('displayBranchCode', () => {
  it('hides the suffix that keeps another business\'s branch code unique', () => {
    expect(displayBranchCode('main~017uvki10i')).toBe('main');
    expect(displayBranchCode('lusaka-2~abc123')).toBe('lusaka-2');
  });
  it('leaves the original business\'s plain codes alone', () => {
    expect(displayBranchCode('main')).toBe('main');
    expect(displayBranchCode(undefined)).toBeUndefined();
  });
});
