/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  behaviourBody,
  behaviourFailure,
  behaviourNoteText,
  behaviourSaveError,
} from './behaviour-save';

const values = {
  botRebaseLabel: '  rebase  ',
  hideDependencyDashboard: true,
  ignoredTitles: ['a', 'b'],
};

describe('behaviourBody', () => {
  test('sends the trimmed label alone', () => {
    expect(behaviourBody('botRebaseLabel', values)).toEqual({
      botRebaseLabel: 'rebase',
    });
  });

  test('sends the dashboard flag alone', () => {
    expect(behaviourBody('hideDependencyDashboard', values)).toEqual({
      hideDependencyDashboard: true,
    });
  });

  test('sends the ignored titles alone', () => {
    expect(behaviourBody('ignoredTitles', values)).toEqual({
      ignoredTitles: ['a', 'b'],
    });
  });
});

describe('behaviourSaveError', () => {
  test('uses the server message', () => {
    expect(behaviourSaveError({ error: 'too long' })).toBeInstanceOf(Error);
    expect(behaviourSaveError({ error: 'too long' }).message).toBe('too long');
  });

  test('falls back to "save failed" and keeps the field', () => {
    const err = behaviourSaveError({ error: '', field: 'botRebaseLabel' });
    expect(err.message).toBe('save failed');
    expect(err.field).toBe('botRebaseLabel');
  });
});

describe('behaviourFailure', () => {
  const labels = { botRebaseLabel: 'Rebase label' };

  test('swaps the field name for its label', () => {
    const err = Object.assign(new Error('botRebaseLabel is too long'), {
      field: 'botRebaseLabel',
    });
    expect(behaviourFailure(err, labels)).toBe('Rebase label is too long');
  });

  test('keeps the message when the field has no label', () => {
    const err = Object.assign(new Error('x is bad'), { field: 'x' });
    expect(behaviourFailure(err, labels)).toBe('x is bad');
  });

  test('keeps the message when there is no field', () => {
    expect(behaviourFailure(new Error('boom'), labels)).toBe('boom');
  });

  test('says it could not save when there is no message', () => {
    expect(behaviourFailure(new Error(''), labels)).toBe(
      'Could not save settings.',
    );
  });

  test('says it could not save when a field has no label and no message', () => {
    const err = Object.assign(new Error(''), { field: 'x' });
    expect(behaviourFailure(err, labels)).toBe('Could not save settings.');
  });
});

describe('behaviourNoteText', () => {
  test('ignored titles say Not saved.', () => {
    expect(behaviourNoteText('ignoredTitles', 'refused')).toBe('Not saved.');
  });

  test('the others show the message', () => {
    expect(behaviourNoteText('botRebaseLabel', 'refused')).toBe('refused');
    expect(behaviourNoteText('hideDependencyDashboard', 'refused')).toBe(
      'refused',
    );
  });
});
