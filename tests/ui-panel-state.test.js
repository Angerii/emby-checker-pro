import { describe, expect, it } from 'vitest';

import {
  buildPanelStatePayload,
  normalizePanelState
} from '../src/ui/panel-state.js';

describe('UI panel state helpers', () => {
  it('returns default panel state for missing or invalid saved values', () => {
    const expectedDefault = {
      top: 16,
      right: 16,
      left: null,
      docked: false,
      side: 'right',
      hidden: false
    };

    expect(normalizePanelState(null)).toEqual(expectedDefault);
    expect(normalizePanelState('bad')).toEqual(expectedDefault);
    expect(normalizePanelState([])).toEqual(expectedDefault);
  });

  it('normalizes partial or malformed saved panel state fields', () => {
    expect(normalizePanelState({
      top: Number.NaN,
      right: '20',
      left: Infinity,
      docked: 1,
      side: 'center',
      hidden: 'yes'
    })).toEqual({
      top: 16,
      right: 16,
      left: null,
      docked: true,
      side: 'right',
      hidden: true
    });
  });

  it('keeps valid saved panel state values', () => {
    expect(normalizePanelState({
      top: 42,
      right: 18,
      left: 120,
      docked: true,
      side: 'left',
      hidden: true
    })).toEqual({
      top: 42,
      right: 18,
      left: 120,
      docked: true,
      side: 'left',
      hidden: true
    });
  });

  it('builds the persisted panel state payload from runtime state', () => {
    expect(buildPanelStatePayload({
      top: 42,
      right: 18,
      left: null,
      docked: false,
      side: 'right',
      hidden: true,
      ignored: 'value'
    })).toEqual({
      top: 42,
      right: 18,
      left: null,
      docked: false,
      side: 'right',
      hidden: true
    });
  });
});
