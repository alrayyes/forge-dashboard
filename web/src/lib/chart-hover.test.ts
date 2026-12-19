/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  labelLeft,
  leftShareLabel,
  openShareLabel,
  shareLabel,
} from './chart-hover';

describe('where a chart row label goes', () => {
  test('after the end of the bar when it fits in the track', () => {
    expect(labelLeft({ track: 300, bar: 100, label: 80 })).toBe(108);
  });

  test('inside the bar, with its end showing, when it does not fit after', () => {
    expect(labelLeft({ track: 300, bar: 280, label: 80 })).toBe(188);
  });

  test('at the right edge of the track when neither fits', () => {
    expect(labelLeft({ track: 120, bar: 60, label: 80 })).toBe(40);
  });

  test('ending at the right edge when wider than the track', () => {
    expect(labelLeft({ track: 60, bar: 30, label: 80 })).toBe(-20);
  });
});

describe('the share a row label adds', () => {
  test('names the count, the total and the rounded percentage', () => {
    expect(shareLabel(9, 39)).toBe('9 of 39 · 23%');
  });

  test('is 0% with nothing to share', () => {
    expect(shareLabel(0, 0)).toBe('0 of 0 · 0%');
  });
});

describe('the share a busiest repo row adds', () => {
  test('puts the rounded percentage first and the open total after it', () => {
    expect(openShareLabel(12, 39)).toBe('31% of 39 open');
  });

  test('is 0% with nothing open', () => {
    expect(openShareLabel(0, 0)).toBe('0% of 0 open');
  });
});

describe('the share a rate limit row adds', () => {
  test('is the rounded percentage of the budget that is left', () => {
    expect(leftShareLabel(4210, 5000)).toBe('84% left');
  });

  test('is 0% when nothing is left or the limit is unknown', () => {
    expect(leftShareLabel(0, 5000)).toBe('0% left');
    expect(leftShareLabel(10, 0)).toBe('0% left');
  });

  test('never goes above 100%, since a count past its limit is not this budget', () => {
    expect(leftShareLabel(6000, 5000)).toBe('100% left');
  });
});
