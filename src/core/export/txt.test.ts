import {mergeTyped} from './txt';

describe('mergeTyped', () => {
  it('puts typed blocks first, once', () => {
    expect(mergeTyped(['Réunion', 'Budget'], 'notes about the budget')).toBe(
      'Réunion\nnotes about the budget',
    );
    expect(mergeTyped(['A'], '')).toBe('A');
  });
});
