import {pageKeys} from './parts';

describe('pageKeys', () => {
  it('pairs PAGEID and rev, empty when either is missing', () => {
    expect(
      pageKeys(
        3,
        new Map([
          [0, 'a'],
          [1, 'b'],
        ]),
        new Map([
          [0, '10'],
          [2, '30'],
        ]),
      ),
    ).toEqual(['a@10', '', '']);
  });
});
