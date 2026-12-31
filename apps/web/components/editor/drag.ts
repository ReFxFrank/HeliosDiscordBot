/** Follows the mouse until it lets go; Esc calls it off. */
export function follow(
  move: (event: PointerEvent) => void,
  done: (cancelled: boolean) => void,
): void {
  const stop = (cancelled: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', up);
    window.removeEventListener('keydown', key, true);
    done(cancelled);
  };
  const up = () => stop(false);
  const cancel = () => stop(true);
  const key = (event: KeyboardEvent) => {
    // Nothing else happens to the project halfway a drag.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') stop(true);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', up);
  window.addEventListener('keydown', key, true);
}
