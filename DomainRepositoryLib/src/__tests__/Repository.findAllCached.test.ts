import type { Entity } from '../Entity';
import { Repository } from '../Repository';

describe('Repository.findAllCached', () => {
  const make = () => {
    const repo = Object.create(Repository.prototype) as unknown as Repository<Entity>;
    let calls = 0;
    repo.findAll = () => [{ n: ++calls } as unknown as Entity];
    repo._allCache = null;
    return repo;
  };

  test('memoizes findAll until cleared', () => {
    const repo = make();
    expect(repo.findAllCached()).toBe(repo.findAllCached());
    repo.clearAllCached();
    expect(repo.findAllCached()).toEqual([{ n: 2 }]);
  });

  test('writes invalidate the memo', () => {
    const repo = make();
    repo.findAllCached();
    expect(() => repo.deleteMany(null)).not.toThrow();
    expect(repo._allCache).toBeNull();
  });
});
