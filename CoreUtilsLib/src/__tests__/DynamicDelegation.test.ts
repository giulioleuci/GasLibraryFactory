/**
 * @file CoreUtilsLib/src/__tests__/DynamicDelegation.test.js
 * @description Unit tests for the shared Facade/DynamicDelegation-pattern helper.
 */

import { DynamicDelegation } from '../utils/DynamicDelegation.js';

describe('DynamicDelegation.delegateMethods', () => {
  it('binds manager methods onto the target with manager as this', () => {
    const target = {} as { getValue: () => number };
    const manager = {
      value: 42,
      getValue() {
        return this.value;
      }
    };

    DynamicDelegation.delegateMethods(target, [{ manager, methods: ['getValue'] }]);

    expect(typeof target.getValue).toBe('function');
    expect(target.getValue()).toBe(42);
  });

  it('wires up methods from multiple managers', () => {
    const target = {} as { foo: () => string; bar: () => string };
    const managerA = { foo: () => 'foo-result' };
    const managerB = { bar: () => 'bar-result' };

    DynamicDelegation.delegateMethods(target, [
      { manager: managerA, methods: ['foo'] },
      { manager: managerB, methods: ['bar'] }
    ]);

    expect(target.foo()).toBe('foo-result');
    expect(target.bar()).toBe('bar-result');
  });

  it('silently skips methods that are missing or not functions on the manager', () => {
    const target: { missingMethod?: unknown; notAFunction?: unknown } = {};
    const manager = { notAFunction: 'nope' };

    DynamicDelegation.delegateMethods(target, [
      { manager, methods: ['missingMethod', 'notAFunction'] }
    ]);

    expect(target.missingMethod).toBeUndefined();
    expect(target.notAFunction).toBeUndefined();
  });

  it('warns via the given logger for methods missing or not functions on the manager', () => {
    const target: { missingMethod?: unknown } = {};
    const manager = { notAFunction: 'nope' };
    const logger = { warn: jest.fn() };

    DynamicDelegation.delegateMethods(
      target,
      [{ manager, methods: ['missingMethod', 'notAFunction'] }],
      logger
    );

    expect(target.missingMethod).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls[0][0]).toContain('missingMethod');
    expect(logger.warn.mock.calls[1][0]).toContain('notAFunction');
  });

  it('returns the target for convenience chaining', () => {
    const target = {};
    const result = DynamicDelegation.delegateMethods(target, []);
    expect(result).toBe(target);
  });

  it('preserves manager internal state across rebinding (closures over manager fields)', () => {
    const target = {} as { increment: () => number };
    class Counter {
      declare count: number;
      constructor() {
        this.count = 0;
      }
      increment() {
        this.count += 1;
        return this.count;
      }
    }
    const manager = new Counter();

    DynamicDelegation.delegateMethods(target, [{ manager, methods: ['increment'] }]);

    expect(target.increment()).toBe(1);
    expect(target.increment()).toBe(2);
    expect(manager.count).toBe(2);
  });
});
