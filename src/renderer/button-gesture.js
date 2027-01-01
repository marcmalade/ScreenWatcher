'use strict';

(function expose(root) {
  // Keeping the gesture independent of the DOM makes cancellation and tap/drag
  // separation testable without granting the renderer access to native APIs.
  function createButtonGesture({ drag, menu, hold = 450, threshold = 6, schedule = setTimeout, cancel = clearTimeout }) {
    let gesture;
    let timer;
    let suppressClick = false;
    const point = (event) => ({ x: event.screenX, y: event.screenY });
    const clearTimer = () => { cancel(timer); timer = undefined; };
    return {
      down(event) {
        if (!gesture) suppressClick = false;
        if (gesture || (event.pointerType === 'mouse' && event.button !== 2)) return false;
        suppressClick = false;
        gesture = { id: event.pointerId, origin: point(event), touch: event.pointerType !== 'mouse', ready: event.pointerType === 'mouse', moved: false, dragging: false };
        if (gesture.touch) timer = schedule(() => {
          if (!gesture) return;
          gesture.ready = true;
          suppressClick = true;
        }, hold);
        return true;
      },
      move(event) {
        if (!gesture || gesture.id !== event.pointerId) return;
        const position = point(event);
        if (Math.hypot(position.x - gesture.origin.x, position.y - gesture.origin.y) < threshold && !gesture.moved) return;
        gesture.moved = true;
        suppressClick = true;
        if (!gesture.ready) { clearTimer(); return; }
        if (!gesture.dragging) { drag('start', gesture.origin); gesture.dragging = true; }
        drag('move', position);
      },
      up(event, cancelled = false) {
        if (!gesture || gesture.id !== event.pointerId) return;
        clearTimer();
        if (gesture.dragging) drag('end', point(event));
        else if (!cancelled && !gesture.moved && gesture.ready) { suppressClick = true; menu(); }
        if (cancelled) suppressClick = true;
        gesture = undefined;
      },
      consumeClick() {
        const suppressed = suppressClick;
        suppressClick = false;
        return suppressed;
      },
    };
  }
  if (typeof module !== 'undefined') module.exports = { createButtonGesture };
  else root.createButtonGesture = createButtonGesture;
})(globalThis);
