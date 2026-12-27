// Closures: buttons with their buttonholes, pairs of knots that hold two ties together, and seams that are zippers. Each one can be open or closed. An open closure
// leaves the mesh as it is and only drops stitches, so the cloth on the body can go on from where it is.
// Pins are stored with the buttons, because they move, turn, copy and cut along with a piece in the same way.
import type { ButtonMark, GarmentProject, PatternPanel, PatternPoint, Seam, Vec2 } from '../types';

/** Diameter of a new button, and how much longer than that its buttonhole is (cm). */
export const BUTTON_SIZE = 1.5;
export const HOLE_EXTRA = 0.3;
/** Width of a new knot (cm). It is only for looks. */
export const KNOT_SIZE = 3;
/** The same on a round cord. */
export const CORD_KNOT_SIZE = 1.5;

export function mapButtons(
  buttons: ButtonMark[] | undefined,
  change: (points: PatternPoint[]) => PatternPoint[],
): ButtonMark[] | undefined {
  return buttons?.map((button) => ({ ...button, at: change([button.at])[0]! }));
}

/** Set or remove the buttons of a piece; one without any has no `buttons` at all. */
export function setButtons(panel: PatternPanel, buttons: ButtonMark[] | undefined): void {
  if (buttons?.length) panel.buttons = buttons;
  else delete panel.buttons;
}

export interface Fastening {
  button: ButtonMark;
  buttonPanel: PatternPanel;
  hole: ButtonMark;
  holePanel: PatternPanel;
}

/** Every button that has a buttonhole, and every pair of knots. One whose other half was deleted counts as loose. */
export function fastenings(panels: PatternPanel[]): Fastening[] {
  const holes = new Map(
    panels.flatMap((panel) => (panel.buttons ?? []).filter((b) => b.kind === 'hole' || b.kind === 'knot').map((hole) => [hole.id, { hole, panel }])),
  );
  return panels.flatMap((panel) =>
    (panel.buttons ?? []).flatMap((button): Fastening[] => {
      const found = button.hole ? holes.get(button.hole) : undefined;
      return found && found.hole.kind === (button.kind === 'button' ? 'hole' : button.kind) ? [{ button, buttonPanel: panel, hole: found.hole, holePanel: found.panel }] : [];
    }),
  );
}

/** Give the buttons of a copied piece their own ids. A buttonhole on another piece keeps its first button. */
export function renewButtons(panel: PatternPanel, newId: () => string): void {
  const ids = new Map(panel.buttons?.map((b) => [b.id, newId()]));
  setButtons(
    panel,
    panel.buttons?.map(({ hole, ...button }) => {
      const copy: ButtonMark = { ...button, id: ids.get(button.id)! };
      const ownHole = hole && ids.get(hole);
      if (ownHole) copy.hole = ownHole;
      else delete copy.open;
      return copy;
    }),
  );
}

/** Whether the two edges are joined at fraction `t` of edge A. */
export function isJoinedAt({ zip, open }: Seam, t: number): boolean {
  if (!zip || !open) return true;
  return zip.opening < 1 && (zip.from === 'start' ? t >= zip.opening - 1e-6 : t <= 1 - zip.opening + 1e-6);
}

/** Where the slider is, as a fraction of edge A. */
export function sliderAt({ zip, open }: Seam): number {
  const opening = open ? zip!.opening : 0;
  return zip!.from === 'start' ? opening : 1 - opening;
}

type Closures = Pick<GarmentProject, 'panels' | 'seams'>;

/** 'none' if there are no closures, 'closed' if all are, and otherwise 'open'. */
export function closureState({ panels, seams }: Closures): 'none' | 'open' | 'closed' {
  const all = [...fastenings(panels).map((f) => f.button), ...seams.filter((s) => s.zip)];
  return all.length === 0 ? 'none' : all.some((c) => c.open) ? 'open' : 'closed';
}

export function closedButtons(panels: PatternPanel[]): number {
  return fastenings(panels).filter(({ button }) => !button.open).length;
}

export function setOpen(closure: { open?: true }, open: boolean): void {
  if (open) closure.open = true;
  else delete closure.open;
}

export function setAllOpen({ panels, seams }: Closures, open: boolean): void {
  for (const { button } of fastenings(panels)) setOpen(button, open);
  for (const seam of seams) if (seam.zip) setOpen(seam, open);
}

/** The lines that mark a button (a circle with a cross), a buttonhole (a slit with ends), a knot (a bow) or a pin (a ring around a dot), at true size. */
export function buttonShape({ kind, at, size }: ButtonMark, grain: number, along: boolean): { points: Vec2[]; closed?: boolean; solid?: boolean }[] {
  const r = size / 2;
  const line = (angle: number, middle: Vec2, half: number): Vec2[] => {
    const [x, y] = [Math.cos(angle) * half, Math.sin(angle) * half];
    return [{ x: middle.x - x, y: middle.y - y }, { x: middle.x + x, y: middle.y + y }];
  };
  const circle = (radius: number): Vec2[] =>
    Array.from({ length: 24 }, (_, i) => {
      const angle = (i * Math.PI) / 12;
      return { x: at.x + Math.cos(angle) * radius, y: at.y + Math.sin(angle) * radius };
    });
  if (kind === 'pin') return [{ points: circle(r), closed: true }, { points: circle(r * 0.45), closed: true, solid: true }];
  if (kind === 'knot') {
    const [[a, c], [b, d]] = [line(grain + Math.PI / 2 + 0.6, at, r), line(grain + Math.PI / 2 - 0.6, at, r)] as [[Vec2, Vec2], [Vec2, Vec2]];
    return [{ points: [a, c, d, b], closed: true }];
  }
  if (kind === 'button') {
    return [{ points: circle(r), closed: true }, { points: line(grain, at, r * 0.4) }, { points: line(grain + Math.PI / 2, at, r * 0.4) }];
  }
  const angle = along ? grain : grain + Math.PI / 2;
  const slit = line(angle, at, r);
  return [{ points: slit }, ...slit.map((end) => ({ points: line(angle + Math.PI / 2, end, 0.2) }))];
}
