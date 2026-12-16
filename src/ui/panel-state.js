export const DEFAULT_PANEL_STATE = {
  top: 16,
  right: 16,
  left: null,
  docked: false,
  side: 'right',
  hidden: false
};

export function normalizePanelState(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return { ...DEFAULT_PANEL_STATE };
  }

  return {
    top: Number.isFinite(saved.top) ? saved.top : DEFAULT_PANEL_STATE.top,
    right: Number.isFinite(saved.right) ? saved.right : DEFAULT_PANEL_STATE.right,
    left: Number.isFinite(saved.left) ? saved.left : DEFAULT_PANEL_STATE.left,
    docked: Boolean(saved.docked),
    side: saved.side === 'left' ? 'left' : 'right',
    hidden: Boolean(saved.hidden)
  };
}

export function buildPanelStatePayload(panelState) {
  return {
    top: panelState.top,
    right: panelState.right,
    left: panelState.left,
    docked: panelState.docked,
    side: panelState.side,
    hidden: panelState.hidden
  };
}
