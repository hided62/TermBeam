import type { Terminal } from '@xterm/xterm';

function terminalScreen(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('.xterm-screen') : null;
}

function linkAt(screen: HTMLElement, point: MouseEventInit) {
  // Both built-in link providers resolve synchronously. Let xterm find the
  // link at these coordinates, including OSC 8 links with a custom label.
  screen.dispatchEvent(new MouseEvent('mousemove', { ...point, bubbles: false }));
  return screen.classList.contains('xterm-cursor-pointer');
}

function activateLink(screen: HTMLElement, start: MouseEventInit, end: MouseEventInit = start) {
  // xterm's linkifier listens on the screen. Mouse reporting and selection
  // listen on the outer terminal element and must not see this pair.
  screen.dispatchEvent(new MouseEvent('mousedown', { ...start, bubbles: false, buttons: 1 }));
  screen.dispatchEvent(new MouseEvent('mouseup', { ...end, bubbles: false, buttons: 0 }));
}

export function openTerminalLinkAt(
  target: EventTarget,
  point: { clientX: number; clientY: number },
) {
  const screen = terminalScreen(target);
  if (!screen || !linkAt(screen, point)) return false;
  activateLink(screen, point);
  return true;
}

const DRAG_THRESHOLD = 5;

function isDrag(start: MouseEvent, end: MouseEvent) {
  return Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) >= DRAG_THRESHOLD;
}

function mousePosition(event: MouseEvent) {
  return { clientX: event.clientX, clientY: event.clientY };
}

export function bindDesktopLinkGestures(terminal: Terminal) {
  const root = terminal.element;
  if (!root) return;
  let press: { event: MouseEvent; screen: HTMLElement; forwarded: boolean } | undefined;

  const onMouseDown = (event: MouseEvent) => {
    if (
      !event.isTrusted ||
      event.button !== 0 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      terminal.modes.mouseTrackingMode === 'none'
    ) {
      return;
    }
    const screen = terminalScreen(event.target);
    if (!screen || !linkAt(screen, mousePosition(event))) return;

    press = { event, screen, forwarded: false };
    event.preventDefault();
    event.stopPropagation();
  };

  const forwardPress = () => {
    if (!press || press.forwarded) return;
    press.forwarded = true;
    root.dispatchEvent(new MouseEvent('mousedown', press.event));
  };

  const onMouseMove = (event: MouseEvent) => {
    if (press && event.isTrusted && event.buttons & 1 && isDrag(press.event, event)) {
      forwardPress();
    }
  };

  const onMouseUp = (event: MouseEvent) => {
    if (!press || !event.isTrusted || event.button !== 0) return;
    event.stopPropagation();

    const { event: start, screen } = press;
    if (press.forwarded || isDrag(start, event)) {
      // Replay the press before the drag reaches xterm and pair it with a
      // release even when the pointer returns to the link or leaves the pane.
      forwardPress();
      press = undefined;
      root.dispatchEvent(new MouseEvent('mouseup', event));
      return;
    }

    press = undefined;
    if (terminalScreen(event.target) === screen && linkAt(screen, mousePosition(start))) {
      activateLink(screen, mousePosition(start), mousePosition(event));
    }
  };

  const cancelPress = () => {
    const pending = press;
    press = undefined;
    if (pending?.forwarded) {
      root.dispatchEvent(
        new MouseEvent('mouseup', { ...mousePosition(pending.event), bubbles: true }),
      );
    }
  };

  root.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('blur', cancelPress);
  return () => {
    cancelPress();
    root.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    window.removeEventListener('blur', cancelPress);
  };
}
