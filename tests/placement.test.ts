import { describe, expect, it } from 'vitest';
import { axisRotation, movePlacement, movePoint, NO_ROTATION, placementRotation, rotate, type Triple } from '../src/pattern/placement';
import { mirrorPlacement } from '../src/pattern/mirrorLink';
import { handleOutline, startHandleDrag, type GizmoView, type Ray } from '../src/sim/gizmo';
import type { PanelPlacement } from '../src/types';

const start: PanelPlacement = {
  zone: 'left',
  position: { x: 0.26, y: 0.1, z: 0.02 },
  rotationY: 1.2,
  rotationX: 0.3,
  rotationZ: -0.5,
  curvature: 0.14,
};
const at = (p: PanelPlacement, v: Triple): Triple => {
  const r = rotate(placementRotation(p), v);
  return [p.position.x + r[0], p.position.y + r[1], p.position.z + r[2]];
};
const expectNear = (a: Triple, b: Triple) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 3));
const corner: Triple = [0.2, -0.3, 0.05];

describe('moving a placed piece', () => {
  it('stores the move so that a rebuilt piece lands in the same place', () => {
    for (const axis of [0, 1, 2] as const) {
      for (const angle of [0.4, -2, Math.PI]) {
        const move = { rotation: axisRotation(axis, angle), pivot: [0.3, 0, 0.1] as Triple, offset: [0.05, 0, -0.02] as Triple };
        expectNear(at(movePlacement(start, move), corner), movePoint(move, at(start, corner)));
      }
    }
  });

  it('survives a piece tilted exactly flat', () => {
    const level = { ...start, rotationX: 0, rotationZ: 0 };
    const move = { rotation: axisRotation(0, Math.PI / 2), pivot: [0, 0, 0] as Triple, offset: [0, 0, 0] as Triple };
    const front = { ...level, rotationY: 0 };
    expectNear(at(movePlacement(front, move), corner), movePoint(move, at(front, corner)));
  });

  it('keeps the rotation when only shifting', () => {
    const moved = movePlacement(start, { rotation: NO_ROTATION, pivot: [0, 0, 0], offset: [0.1, 0, 0] });
    expect(moved).toEqual({ ...start, moved: true, position: { x: 0.36, y: 0.1, z: 0.02 } });
  });

  it('mirrors a tilted piece across the centre plane', () => {
    const [x, y, z] = at(start, corner);
    expectNear(at(mirrorPlacement(start), [-corner[0], corner[1], corner[2]]), [-x, y, z]);
  });
});

// Camera 2 m in front of the origin, 500 px per unit of slope, screen centre at (0, 0).
const view: GizmoView = {
  eye: [0, 0, 2],
  toScreen: ([x, y, z]) => ({ x: (x / (2 - z)) * 500, y: (-y / (2 - z)) * 500 }),
  metresPerPx: ([, , z]) => (2 - z) / 500,
};
const rayTo = (x: number, y: number): Ray => {
  const l = Math.hypot(x / 500, y / 500, 1);
  return { origin: [0, 0, 2], dir: [x / 500 / l, -y / 500 / l, -1 / l] };
};
const drag = (kind: 'move' | 'turn', axis: 0 | 1 | 2, from: [number, number], to: [number, number]) =>
  startHandleDrag({ kind, axis }, [0, 0, 0], view, rayTo(...from), { x: from[0], y: from[1] })(
    rayTo(...to), { x: to[0], y: to[1] });

describe('3D handles', () => {
  it('moves along one axis only, by the dragged distance', () => {
    expectNear(drag('move', 0, [100, 0], [150, 0]).offset, [0.2, 0, 0]);
    expectNear(drag('move', 1, [0, -100], [0, -150]).offset, [0, 0.2, 0]);
  });

  it('turns a facing ring with the pointer', () => {
    expectNear(rotate(drag('turn', 2, [66, 0], [0, -66]).rotation, [1, 0, 0]), [0, 1, 0]);
  });

  it('turns a ring seen from the side the way its near edge is pushed', () => {
    const near: Triple = [0, 0, 0.1];
    expect(rotate(drag('turn', 1, [0, 0], [30, 0]).rotation, near)[0]).toBeGreaterThan(0.02);
    expect(rotate(drag('turn', 0, [0, 0], [0, -30]).rotation, near)[1]).toBeGreaterThan(0.02);
  });

  it('hides the arrow that points at the camera', () => {
    expect(handleOutline({ kind: 'move', axis: 2 }, [0, 0, 0], view)).toEqual([]);
    expect(handleOutline({ kind: 'move', axis: 0 }, [0, 0, 0], view)).toHaveLength(2);
  });
});
