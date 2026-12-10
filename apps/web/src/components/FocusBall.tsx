'use client';

/** One reachable control that never forwards its tap to the game. */
export function FocusBall({ focused, onToggle }: { focused: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="fb-focus-ball"
      aria-pressed={focused}
      aria-label={focused ? 'Show game controls' : 'Focus mode: hide game controls'}
      title={focused ? 'Show app controls' : 'Hide app controls'}
      onClick={(event) => {
        onToggle();
        if (event.detail > 0) event.currentTarget.blur();
      }}
    >
      <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={focused ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5' : 'M4 9V4h5m11 5V4h-5M4 15v5h5m11-5v5h-5'} />
      </svg>
    </button>
  );
}
