import { describe, it, expect, vi } from 'vitest';
import { holdBack, isOnSheetEntry } from './backStack';

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const pressBack = async () => {
  window.history.back();
  await settle();
};

describe('the back button while sheets are open', () => {
  it('closes the sheet in front first, then the one behind', async () => {
    const behind = vi.fn(() => releaseBehind());
    const front = vi.fn(() => releaseFront());
    const releaseBehind = holdBack(behind);
    const releaseFront = holdBack(front);
    await settle();

    await pressBack();
    expect(front).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();

    await pressBack();
    expect(behind).toHaveBeenCalledTimes(1);
    expect(isOnSheetEntry()).toBe(false);
  });

  it('keeps the button when the sheet stays open, as during a payment', async () => {
    const stay = vi.fn();
    const release = holdBack(stay);
    await settle();
    await pressBack();
    await pressBack();
    expect(stay).toHaveBeenCalledTimes(2);
    release();
    await settle();
  });

  it('gives the entry back when the sheet is closed on screen', async () => {
    const release = holdBack(() => {});
    await settle();
    expect(isOnSheetEntry()).toBe(true);
    release();
    await settle();
    expect(isOnSheetEntry()).toBe(false);
  });
});
