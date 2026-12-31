import { describe, expect, test } from 'bun:test';
import { inOwnTask } from './own-task';

const later = () => new Promise((done) => setTimeout(done, 1));

describe('inOwnTask', () => {
  test('runs the work after the task that asked for it', async () => {
    let runs = 0;
    inOwnTask(() => runs++);
    expect(runs).toBe(0);
    await later();
    expect(runs).toBe(1);
  });

  test('drops work that was called off first', async () => {
    let runs = 0;
    const callOff = inOwnTask(() => runs++);
    callOff();
    await later();
    expect(runs).toBe(0);
  });
});
