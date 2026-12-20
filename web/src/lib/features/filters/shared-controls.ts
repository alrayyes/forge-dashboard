type Inputs = {
  quickPills: () => void;
  autoMerge: () => void;
  refs: () => void;
  // Puts the shared bar's own controls back to the loaded filters.
  restore: () => void;
};

// Keeps the shared bar's controls in step with the filters. Moved out of
// startDashboard (#6994).
export function createSharedControls(i: Inputs) {
  let restored = false;
  const syncPills = () => {
    i.quickPills();
    i.autoMerge();
    i.refs();
  };
  const syncToState = () => {
    syncPills();
    i.restore();
  };
  return {
    syncPills,
    syncToState,
    // True once the first snapshot has restored the controls.
    restored: () => restored,
    restoreFromSnapshot: () => {
      restored = true;
      syncToState();
    },
  };
}
