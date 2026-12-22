// Two-finger pan/pinch tracking shared by the 2D editor and the 3D viewport.

type PointerInfo = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'clientX' | 'clientY'>;

export interface ClientPoint {
  clientX: number;
  clientY: number;
}

export interface PinchStep {
  /** Midpoint between the fingers before and after this move. */
  from: ClientPoint;
  to: ClientPoint;
  /** Finger spacing after / before this move (> 1 when spreading). */
  scale: number;
}

export class TouchPinch {
  private touches = new Map<number, ClientPoint>();

  /** True from the second finger landing until every finger has lifted. */
  active = false;

  /**
   * Decide what a pointerdown means, given the pointer currently dragging in the view (if any).
   * 'start': begin a normal one-pointer action. 'pinch': navigate only. 'ignore': drop the event.
   * If `dragId` is set and the result is not 'ignore', the caller must cancel that drag.
   */
  down(event: PointerInfo, dragId: number | null): 'start' | 'pinch' | 'ignore' {
    const touchBusy = this.active || (dragId !== null && this.touches.has(dragId));
    if (event.pointerType === 'touch' && (dragId === null || touchBusy)) {
      this.touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      if (this.touches.size < 2) return 'start';
      this.active = true;
      return 'pinch';
    }
    if (event.pointerType === 'pen' && touchBusy) {
      // The pen wins over a resting palm or finger.
      this.touches.clear();
      this.active = false;
      return 'start';
    }
    return dragId === null && !this.active ? 'start' : 'ignore';
  }

  /** Update a finger; returns the view change while two fingers are down. */
  move(event: PointerInfo): PinchStep | null {
    if (!this.touches.has(event.pointerId)) return null;
    const before = [...this.touches.values()];
    this.touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    const after = [...this.touches.values()];
    if (after.length < 2) return null;
    return {
      from: midpoint(before),
      to: midpoint(after),
      scale: Math.max(1, spacing(after)) / Math.max(1, spacing(before)),
    };
  }

  /** Handle pointerup/pointercancel. Returns true if the event belonged to a pinch. */
  up(event: PointerInfo): boolean {
    const wasPinch = this.active && this.touches.has(event.pointerId);
    this.touches.delete(event.pointerId);
    if (this.touches.size === 0) this.active = false;
    return wasPinch;
  }
}

function midpoint(points: ClientPoint[]): ClientPoint {
  const [a, b] = [points[0]!, points[1]!];
  return { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 };
}

function spacing(points: ClientPoint[]): number {
  const [a, b] = [points[0]!, points[1]!];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
