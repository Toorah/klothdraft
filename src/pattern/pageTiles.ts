// Works out how the pages of a tiled pattern fit together: where each page is cut, which page goes where, and the
// lines of the joined sheet. Everything is in points, from the top-left corner.
import type { JoinedPages, PageBox, PageTile, Vec2 } from '../types';
import { cubicAt, splitCubic, type Cubic } from './curveFit';
import type { LinePath } from './outlines';

/** A text on a page and where it stands. */
export interface PageText extends Vec2 {
  text: string;
}

export interface PageContent {
  width: number;
  height: number;
  /** Visible lines. */
  lines: LinePath[];
  /** Outlines of the areas that drawings on the page are limited to. */
  clips: LinePath[];
  texts: PageText[];
}

export interface PageLayout {
  tiles: PageTile[];
  box: PageBox;
  /** What the places come from. `order` is only a guess: the pages in the order of the file. */
  basis: 'numbers' | 'lines' | 'order';
}

type Side = 'left' | 'right' | 'top' | 'bottom';
const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];

/** Points. Lines this close to a cut line are the cut line itself. */
const ON_CUT = 0.75;
/** Points. Lines continue on the next page if they cross the cut this close together. */
const CROSSING_GAP = 2;
/** Points. Lines whose ends on both sides of a cut are this close, about 1 mm, are one line. */
const JOIN_GAP = 3;
/** Part of the page. Cut lines are at least this long, and at most this far from the edge of the page. */
const CUT_LENGTH = 0.6;
const CUT_MARGIN = 0.2;
/** Points. Page numbers stand in the same spot of every page, give or take this much. */
const SAME_SPOT = 15;
/** Pages before the first tile, such as a cover, that are tried when pages have no numbers. */
const MAX_FRONT_PAGES = 5;

export function layoutSize(tiles: readonly PageTile[]): { columns: number; rows: number } {
  return {
    columns: Math.max(0, ...tiles.map((t) => t.col + 1)),
    rows: Math.max(0, ...tiles.map((t) => t.row + 1)),
  };
}

/** Moves the layout so that its first column and row are 0, and puts the tiles in reading order. */
export function tidyTiles(tiles: readonly PageTile[]): PageTile[] {
  const col = Math.min(...tiles.map((t) => t.col));
  const row = Math.min(...tiles.map((t) => t.row));
  return tiles
    .map((t) => ({ page: t.page, col: t.col - col, row: t.row - row }))
    .sort((a, b) => a.row - b.row || a.col - b.col);
}

export function inReadingOrder(pages: readonly number[], columns: number): PageTile[] {
  return pages.map((page, i) => ({ page, col: i % columns, row: Math.floor(i / columns) }));
}

/** The box that is left when neighbouring pages overlap this much. The cut keeps its place within the overlap. */
export function boxForOverlap(width: number, height: number, across: number, down: number, box: PageBox): PageBox {
  const share = (before: number, total: number) => (total > 0.5 ? before / total : 0.5);
  return {
    x: across * share(box.x, width - box.width),
    y: down * share(box.y, height - box.height),
    width: width - across,
    height: height - down,
  };
}

/** Finds the cut lines and the place of every page. Pages without a place are left out of `tiles`. */
export function estimateLayout(pages: readonly PageContent[]): PageLayout {
  const { width, height } = pages[0]!;
  const box = findBox(pages);
  const crossings = pages.map((page) => findCrossings(page, box));
  const memo = new Map<string, number>();
  const pairScore = (a: number, b: number, side: 'right' | 'bottom'): number => {
    const key = `${a},${b},${side}`;
    let score = memo.get(key);
    if (score === undefined) {
      score = matchCrossings(crossings[a - 1]![side], crossings[b - 1]![side === 'right' ? 'left' : 'top']);
      memo.set(key, score);
    }
    return score;
  };
  const scoreOf = (tiles: PageTile[]): number => {
    const at = new Map(tiles.map((t) => [`${t.col},${t.row}`, t.page]));
    let score = 0;
    for (const { page, col, row } of tiles) {
      const right = at.get(`${col + 1},${row}`);
      const below = at.get(`${col},${row + 1}`);
      if (right) score += pairScore(page, right, 'right');
      if (below) score += pairScore(page, below, 'bottom');
    }
    return score;
  };

  let best: { tiles: PageTile[]; score: number; basis: PageLayout['basis'] } | null = null;
  const consider = (tiles: PageTile[], basis: PageLayout['basis'], minScore: number) => {
    const score = scoreOf(tiles);
    if (score >= minScore && (!best || score > best.score)) best = { tiles, score, basis };
  };

  const numbered = findNumbers(pages);
  if (numbered) {
    // Files disagree on whether the row or the column comes first. The lines tell; without lines it is the row.
    consider(numbered, 'numbers', 0);
    consider(numbered.map(({ page, col, row }) => ({ page, col: row, row: col })), 'numbers', 0);
  }
  const all = pages.map((_, i) => i + 1).filter((n) => isSize(pages[n - 1]!, width, height));
  for (let skip = 0; skip <= Math.min(MAX_FRONT_PAGES, all.length - 2); skip += 1) {
    const rest = all.slice(skip);
    for (let n = 1; n <= rest.length; n += 1) {
      const tiles = inReadingOrder(rest, n);
      consider(tiles, 'lines', 1);
      consider(tiles.map(({ page, col, row }) => ({ page, col: row, row: col })), 'lines', 1);
    }
  }
  const found = best as { tiles: PageTile[]; basis: PageLayout['basis'] } | null;
  if (found) return { tiles: tidyTiles(found.tiles), box, basis: found.basis };
  return { tiles: inReadingOrder(all, Math.ceil(Math.sqrt(all.length))), box, basis: 'order' };
}

function isSize(page: PageContent, width: number, height: number): boolean {
  return Math.abs(page.width - width) < 1 && Math.abs(page.height - height) < 1;
}

/** Whether a segment runs along x = `at` (or y = `at`). */
function runsAlong(segment: Cubic, axis: 'x' | 'y', at: number): boolean {
  return segment.every((p) => Math.abs(p[axis] - at) < ON_CUT);
}

/** The part of each page that is kept: inside the cut lines that at least half of the pages have. */
function findBox(pages: readonly PageContent[]): PageBox {
  const { width, height } = pages[0]!;
  const side = (axis: 'x' | 'y', size: number, along: number, far: boolean): number => {
    const other = axis === 'x' ? 'y' : 'x';
    const votes = new Map<number, number>();
    for (const page of pages) {
      const found = new Set<number>();
      for (const segment of [...page.lines, ...page.clips].flat()) {
        const [a, , , d] = segment;
        const inset = far ? size - a[axis] : a[axis];
        if (inset < 1 || inset > size * CUT_MARGIN) continue;
        if (Math.abs(a[other] - d[other]) < along * CUT_LENGTH || !runsAlong(segment, axis, a[axis])) continue;
        const known = [...votes.keys()].find((v) => Math.abs(v - inset) < ON_CUT / 2);
        found.add(known ?? inset);
        if (known === undefined) votes.set(inset, 0);
      }
      for (const inset of found) votes.set(inset, votes.get(inset)! + 1);
    }
    let best = 0;
    let most = Math.max(2, pages.length / 2) - 0.5;
    for (const [inset, count] of votes) {
      if (count > most || (count === most && inset > best)) [best, most] = [inset, count];
    }
    return best;
  };
  const x = side('x', width, height, false);
  const y = side('y', height, width, false);
  return { x, y, width: width - x - side('x', width, height, true), height: height - y - side('y', height, width, true) };
}

const NUMBER = /^(?:page\s*)?(\d{1,2})\s*[/\-–x.,:]\s*(\d{1,2})$/i;
const LETTER = /^([a-z])\s*-?\s*(\d{1,2})$/i;
const ROW_COLUMN = /\br(?:ow)?\s*(\d{1,2})\W*c(?:ol(?:umn)?)?\s*(\d{1,2})\b/i;

function readNumber(text: string): { row: number; col: number } | null {
  const trimmed = text.trim();
  const numbers = NUMBER.exec(trimmed) ?? ROW_COLUMN.exec(trimmed);
  if (numbers) return { row: Number(numbers[1]), col: Number(numbers[2]) };
  const letter = LETTER.exec(trimmed);
  return letter && { row: letter[1]!.toUpperCase().charCodeAt(0) - 64, col: Number(letter[2]) };
}

/** Places from page numbers such as 2/3 or B3: a different one on every page, always in the same spot. */
function findNumbers(pages: readonly PageContent[]): PageTile[] | null {
  const spots: { at: Vec2; tiles: Map<number, PageTile> }[] = [];
  pages.forEach(({ texts }, i) => {
    for (const { x, y, text } of texts) {
      const place = readNumber(text);
      if (!place) continue;
      let spot = spots.find((s) => Math.hypot(s.at.x - x, s.at.y - y) < SAME_SPOT);
      if (!spot) spots.push((spot = { at: { x, y }, tiles: new Map() }));
      if (!spot.tiles.has(i)) spot.tiles.set(i, { page: i + 1, ...place });
    }
  });
  let best: PageTile[] = [];
  for (const { tiles } of spots) {
    const list = [...tiles.values()];
    const places = new Set(list.map((t) => `${t.col},${t.row}`));
    // "3/28" on every page counts pages; it is not a place.
    const counts = list.every((t) => t.col === list[0]!.col && t.col >= list.length);
    if (places.size === list.length && !counts && list.length > best.length) best = list;
  }
  return best.length >= 2 && best.length >= pages.length / 2 ? tidyTiles(best) : null;
}

/** Where lines cross each side of the box, as distances along that side. */
function findCrossings(page: PageContent, box: PageBox): Record<Side, number[]> {
  const found: Record<Side, number[]> = { left: [], right: [], top: [], bottom: [] };
  for (const segment of withoutCutLines(page.lines, box).flat()) {
    // Files with lines that already stop at the cut count too.
    for (const part of clipSegment(segment, box)) {
      for (const p of [part[0], part[3]]) {
        for (const side of SIDES) {
          const upright = side === 'left' || side === 'right';
          const at = side === 'left' ? box.x : side === 'right' ? box.x + box.width : side === 'top' ? box.y : box.y + box.height;
          if (Math.abs(p[upright ? 'x' : 'y'] - at) < ON_CUT) found[side].push(upright ? p.y - box.y : p.x - box.x);
        }
      }
    }
  }
  for (const side of SIDES) {
    found[side].sort((a, b) => a - b);
    found[side] = found[side].filter((v, i, list) => i === 0 || v - list[i - 1]! > CROSSING_GAP / 2);
  }
  return found;
}

/** Lines that continue on the other page, minus lines that do not. */
function matchCrossings(a: number[], b: number[]): number {
  let matched = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const gap = a[i]! - b[j]!;
    if (Math.abs(gap) < CROSSING_GAP) {
      matched += 1;
      i += 1;
      j += 1;
    } else if (gap < 0) i += 1;
    else j += 1;
  }
  return 3 * matched - a.length - b.length;
}

function withoutCutLines(lines: LinePath[], box: PageBox): LinePath[] {
  const onCut = (s: Cubic) =>
    runsAlong(s, 'x', box.x) || runsAlong(s, 'x', box.x + box.width) || runsAlong(s, 'y', box.y) || runsAlong(s, 'y', box.y + box.height);
  return lines.map((path) => path.filter((s) => !onCut(s))).filter((path) => path.length > 0);
}

/** The parts of a segment inside the box. */
function clipSegment(segment: Cubic, box: PageBox): Cubic[] {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  if (segment.every((p) => p.x >= box.x && p.x <= right && p.y >= box.y && p.y <= bottom)) return [segment];
  if (
    segment.every((p) => p.x < box.x) ||
    segment.every((p) => p.x > right) ||
    segment.every((p) => p.y < box.y) ||
    segment.every((p) => p.y > bottom)
  ) {
    return [];
  }
  const cuts = [
    ...crossingsAt(segment, 'x', box.x),
    ...crossingsAt(segment, 'x', right),
    ...crossingsAt(segment, 'y', box.y),
    ...crossingsAt(segment, 'y', bottom),
  ].sort((a, b) => a - b);
  const parts: Cubic[] = [];
  let rest = segment;
  let from = 0;
  for (const t of [...cuts, 1]) {
    if (t - from < 1e-9) continue;
    const [part, after] = t < 1 ? splitCubic(rest, (t - from) / (1 - from)) : [rest, rest];
    const middle = cubicAt(part, 0.5);
    if (middle.x >= box.x && middle.x <= right && middle.y >= box.y && middle.y <= bottom) parts.push(part);
    rest = after;
    from = t;
  }
  return parts;
}

/** Where along a segment one coordinate reaches `at`. */
function crossingsAt(segment: Cubic, axis: 'x' | 'y', at: number): number[] {
  const STEPS = 16;
  const value = (t: number) => cubicAt(segment, t)[axis] - at;
  const found: number[] = [];
  for (let i = 0; i < STEPS; i += 1) {
    let low = i / STEPS;
    let high = (i + 1) / STEPS;
    const below = value(low) < 0;
    if (below === value(high) < 0) continue;
    for (let round = 0; round < 40; round += 1) {
      const middle = (low + high) / 2;
      if (value(middle) < 0 === below) low = middle;
      else high = middle;
    }
    found.push((low + high) / 2);
  }
  return found;
}

/** The lines of the joined sheet: each page cut at the box, and lines that go on from page to page in one piece. */
export function joinLines(pages: readonly LinePath[][], { box, tiles }: JoinedPages): LinePath[] {
  return connectAcrossCuts(
    tiles.flatMap((tile, i) => tileLines(pages[i]!, tile, box)),
    box,
  );
}

function tileLines(lines: LinePath[], tile: PageTile, box: PageBox): LinePath[] {
  const dx = tile.col * box.width - box.x;
  const dy = tile.row * box.height - box.y;
  const move = (p: Vec2): Vec2 => ({ x: p.x + dx, y: p.y + dy });
  const result: LinePath[] = [];
  for (const path of withoutCutLines(lines, box)) {
    const runs: LinePath[] = [];
    let run: Cubic[] = [];
    const finish = () => {
      if (run.length > 0) runs.push(run);
      run = [];
    };
    for (const segment of path) {
      const parts = clipSegment(segment, box);
      if (parts.length === 0) finish();
      for (const [a, b, c, d] of parts) {
        const from = move(a);
        const last = run[run.length - 1];
        if (last && distance(last[3], from) > 1e-6) finish();
        run.push([from, move(b), move(c), move(d)]);
      }
    }
    finish();
    // A closed line that was cut goes on where it was started.
    const last = runs[runs.length - 1];
    if (runs.length > 1 && distance(last![last!.length - 1]![3], runs[0]![0]![0]) < 1e-6) runs[0]!.unshift(...runs.pop()!);
    result.push(...runs);
  }
  return result;
}

/** One end of a line that stops at a cut, and the direction in which it would go on. */
interface CutEnd {
  path: LinePath;
  atStart: boolean;
  at: Vec2;
  ahead: Vec2;
}

function connectAcrossCuts(lines: LinePath[], box: PageBox): LinePath[] {
  const offCut = (v: number, size: number) => Math.abs(v - Math.round(v / size) * size);
  const ends: CutEnd[] = lines.flatMap((path) => {
    const first = path[0]!;
    const last = path[path.length - 1]!;
    const both = [
      { path, atStart: true, at: first[0], ahead: direction(cubicAt(first, 0.05), first[0]) },
      { path, atStart: false, at: last[3], ahead: direction(cubicAt(last, 0.95), last[3]) },
    ];
    return both.filter(({ at }) => offCut(at.x, box.width) < ON_CUT || offCut(at.y, box.height) < ON_CUT);
  });

  const pairs: { a: CutEnd; b: CutEnd; rank: number }[] = [];
  ends.forEach((a, i) => {
    for (const b of ends.slice(i + 1)) {
      const gap = distance(a.at, b.at);
      const straight = -(a.ahead.x * b.ahead.x + a.ahead.y * b.ahead.y);
      if (gap < JOIN_GAP && straight > 0.8) pairs.push({ a, b, rank: gap + (1 - straight) * JOIN_GAP });
    }
  });
  pairs.sort((p, q) => p.rank - q.rank);
  const other = new Map<CutEnd, CutEnd>();
  for (const { a, b } of pairs) {
    if (other.has(a) || other.has(b)) continue;
    other.set(a, b);
    other.set(b, a);
  }

  const endOf = new Map(ends.map((end) => [end.path, {} as { start?: CutEnd; end?: CutEnd }]));
  for (const end of ends) endOf.get(end.path)![end.atStart ? 'start' : 'end'] = end;
  const done = new Set<LinePath>();
  /** Follows a line from page to page. Both sides of a cut are moved to the middle between them. */
  const follow = (path: LinePath, fromStart: boolean): LinePath => {
    const joined: LinePath = [];
    for (let next: LinePath | null = path, forward = fromStart; next && !done.has(next); ) {
      done.add(next);
      const part: LinePath = forward ? next : next.map(([a, b, c, d]): Cubic => [d, c, b, a]).reverse();
      const pull = (end: CutEnd | undefined): Vec2 | null => {
        const across = end && other.get(end);
        return across ? { x: (end.at.x + across.at.x) / 2, y: (end.at.y + across.at.y) / 2 } : null;
      };
      const at: { start?: CutEnd; end?: CutEnd } = endOf.get(next) ?? {};
      const [entry, exit]: (CutEnd | undefined)[] = forward ? [at.start, at.end] : [at.end, at.start];
      const [from, to] = [pull(entry), pull(exit)];
      const moved = [...part];
      if (from) moved[0] = [from, moved[0]![1], moved[0]![2], moved[0]![3]];
      const last = moved[moved.length - 1]!;
      if (to) moved[moved.length - 1] = [last[0], last[1], last[2], to];
      joined.push(...moved);
      const across: CutEnd | undefined = exit && other.get(exit);
      next = across ? across.path : null;
      forward = across?.atStart ?? true;
    }
    return joined;
  };
  const result: LinePath[] = [];
  // Open lines from their loose ends first; what is left after that is closed.
  for (const path of lines) {
    const { start, end } = endOf.get(path) ?? {};
    if (done.has(path)) continue;
    if (!start || !other.has(start)) result.push(follow(path, true));
    else if (!end || !other.has(end)) result.push(follow(path, false));
  }
  for (const path of lines) if (!done.has(path)) result.push(follow(path, true));
  return result;
}

function direction(from: Vec2, to: Vec2): Vec2 {
  const length = distance(from, to) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
