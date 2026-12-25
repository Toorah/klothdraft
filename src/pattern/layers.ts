// Layers: the pieces in the order in which they lie on top of each other, later ones on top, and in groups.
// The order of `panels` is the only order there is. A group is where its first piece is, and its pieces stay together.
import type { GarmentProject, LayerGroup, PatternPanel } from '../types';

type Layered = Pick<GarmentProject, 'panels' | 'groups'>;
export type LayerFlag = 'hidden' | 'off' | 'locked';

/** From the bottom layer up. */
export type LayerNode = { id: string; item: PatternPanel; children?: undefined } | { id: string; item: LayerGroup; children: LayerNode[] };

/** Where a layer is dropped. */
export type LayerSpot = { at: 'above' | 'below' | 'in'; id: string } | { at: 'bottom' };

/** The group and the groups around it, from the inside out. */
function groupsAround(id: string | undefined, groups: LayerGroup[] = []): LayerGroup[] {
  const around: LayerGroup[] = [];
  for (let group = groups.find((g) => g.id === id); group && !around.includes(group); ) {
    around.push(group);
    const { parent } = group;
    group = groups.find((g) => g.id === parent);
  }
  return around;
}

export function layerTree({ panels, groups }: Layered): LayerNode[] {
  const root: LayerNode[] = [];
  const known = new Map<string, LayerNode[]>();
  for (const panel of panels) {
    let list = root;
    for (const group of groupsAround(panel.group, groups).reverse()) {
      let children = known.get(group.id);
      if (!children) {
        known.set(group.id, (children = []));
        list.push({ id: group.id, item: group, children });
      }
      list = children;
    }
    list.push({ id: panel.id, item: panel });
  }
  return root;
}

/** Writes a tree back; groups without pieces are gone then. */
function applyTree(project: Layered, tree: LayerNode[]): void {
  const panels: PatternPanel[] = [];
  const groups: LayerGroup[] = [];
  const visit = (nodes: LayerNode[], group: string | undefined) => {
    for (const node of nodes) {
      if (!node.children) {
        node.item.group = group;
        if (!group) delete node.item.group;
        panels.push(node.item);
      } else if (node.children.length > 0) {
        node.item.parent = group;
        if (!group) delete node.item.parent;
        groups.push(node.item);
        visit(node.children, node.id);
      }
    }
  };
  visit(tree, undefined);
  project.panels = panels;
  if (groups.length > 0) project.groups = groups;
  else delete project.groups;
}

/** Puts the pieces of each group together, such as a new copy that came last, and drops empty and unknown groups. */
export function tidyLayers(project: Layered): void {
  if (project.groups || project.panels.some((panel) => panel.group)) applyTree(project, layerTree(project));
}

/** The list that holds a layer, and its place there. Does not look inside the group `except`. */
function find(tree: LayerNode[], id: string, except?: string): { list: LayerNode[]; index: number; parent?: LayerNode } | undefined {
  const index = tree.findIndex((node) => node.id === id);
  if (index >= 0) return { list: tree, index };
  for (const node of tree) {
    const found = node.children && node.id !== except && find(node.children, id, except);
    if (found) return { ...found, parent: found.parent ?? node };
  }
  return undefined;
}

export function moveLayer(project: Layered, id: string, spot: LayerSpot): void {
  const tree = layerTree(project);
  const from = find(tree, id);
  if (!from) return;
  const [node] = from.list.splice(from.index, 1);
  if (spot.at === 'bottom') tree.unshift(node!);
  else {
    const to = find(tree, spot.id); // not there if it is inside the moved layer, or the layer itself
    if (!to) return;
    const target = to.list[to.index]!;
    if (spot.at === 'in') target.children?.push(node!);
    else to.list.splice(to.index + (spot.at === 'above' ? 1 : 0), 0, node!);
  }
  applyTree(project, tree);
}

/** Where one step up or down leads: past the next layer, into an open group (only for pieces), or out of its own. Undefined at the end. */
export function stepSpot(project: Layered, id: string, up: boolean, isOpen: (group: string) => boolean): LayerSpot | undefined {
  const from = find(layerTree(project), id);
  if (!from) return undefined;
  const at = up ? 'above' : 'below';
  const next = from.list[from.index + (up ? 1 : -1)];
  if (!next) return from.parent && { at, id: from.parent.id };
  if (!next.children || from.list[from.index]!.children || !isOpen(next.id)) return { at, id: next.id };
  return up ? { at: 'below', id: next.children[0]!.id } : { at: 'in', id: next.id };
}

/** Puts layers into a new group, at the place of the top one. */
export function groupLayers(project: Layered, ids: readonly string[], id: string): void {
  const tree = layerTree(project);
  const chosen: LayerNode[] = [];
  let top: LayerNode[] | undefined;
  const collect = (nodes: LayerNode[]) => {
    for (const node of nodes) {
      if (ids.includes(node.id)) {
        chosen.push(node);
        top = nodes;
      } else if (node.children) collect(node.children);
    }
  };
  collect(tree);
  if (!top) return;
  const numbers = (project.groups ?? []).map(({ name }) => Number(/^Group (\d+)$/.exec(name)?.[1] ?? 0));
  top[top.indexOf(chosen.at(-1)!)] = { id, item: { id, name: `Group ${Math.max(0, ...numbers) + 1}` }, children: chosen };
  for (const node of chosen) {
    const old = find(tree, node.id, id);
    old?.list.splice(old.index, 1);
  }
  applyTree(project, tree);
}

/** Leaves the layers of a group where they are, without the group. They keep what was switched on it. */
export function ungroupLayers(project: Layered, id: string): void {
  const tree = layerTree(project);
  const from = find(tree, id);
  const group = from?.list[from.index];
  if (!from || !group?.children) return;
  for (const flag of ['hidden', 'off', 'locked'] as const) {
    if (group.item[flag]) for (const { item } of group.children) item[flag] = true;
  }
  from.list.splice(from.index, 1, ...group.children);
  applyTree(project, tree);
}

/** Whether a piece, or a group around it, has this switched on. */
export function hasFlag(project: Layered, panel: PatternPanel, flag: LayerFlag): boolean {
  return !!panel[flag] || groupHasFlag(project, panel.group, flag);
}

/** Whether a group, or one around it, has this switched on. */
export function groupHasFlag({ groups }: Layered, id: string | undefined, flag: LayerFlag): boolean {
  return groupsAround(id, groups).some((group) => group[flag]);
}

/** The pieces that are part of the garment now, each locked if its group is. */
export function wornPieces(project: Layered): PatternPanel[] {
  return project.panels
    .filter((panel) => !hasFlag(project, panel, 'off'))
    .map((panel) => (!panel.locked && hasFlag(project, panel, 'locked') ? { ...panel, locked: true } : panel));
}
