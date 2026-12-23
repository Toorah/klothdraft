// Changed from upstream Atelier 3D: Duplicate Selected Panel menu item; copies are placed clear of other panels.
// Atelier 3D — Multi-tab studio wiring 2D Pattern Editor, Avatar Measurements, Fabric Inspector,
// Dropdown Menus, Project Storage, and 3D WebGPU NeDO Solver
// Changed from upstream Atelier 3D: Seam Colours toggle; snapping and linked mirrored pieces; separate workspace modes;
// messages shown in any mode; pen and finger controls; piece actions in ActionBar.ts; fabric library shared by all
// open projects; reference file behind the pieces, and pieces made from it; move and turn handles in 3D;
// switches for the sewing marks, also when printing; all open tabs return after a reload;
// choice of design and light or dark; shortcuts run from the table in ui/shortcuts.ts;
// buttons and zippers that open and close; build number and list of changes.
import type { AvatarMeasurements, FabricPreset, GarmentProject, PatternPanel, PlacementZone, SheetReference } from './types';
import { createBodiceALineDress, createSimpleTop } from './pattern/presets';
import { closedButtons, closureState, renewButtons, setAllOpen } from './pattern/closures';
import { exportPanelsToSvg, importSvgToPanels } from './pattern/svgIO';
import { exportPanelsToPdf, planPdfTiles, type PaperFormat } from './pattern/pdfExport';
import { MARK_KINDS, type MarkKind } from './pattern/marks';
import { CM_PER_POINT } from './pattern/reference';
import { movePlacement } from './pattern/placement';
import { useLightSeamColors } from './pattern/seamColors';
import { buildGarmentMesh } from './pattern/triangulate';
import { isBuiltInFabric } from './fabric/presets';
import {
  addFabricCopy,
  adoptProjectFabrics,
  FALLBACK_FABRIC_ID,
  loadLibrary,
  saveLibrary,
} from './fabric/library';
import { FabricPanel } from './ui/FabricPanel';
import { ActionBar } from './ui/ActionBar';
import { AvatarPanel } from './ui/AvatarPanel';
import { initChangeList } from './ui/changeList';
import { openReference } from './ui/referenceSource';
import { PatternEditor2D, type EditorTool } from './ui/PatternEditor2D';
import { attachStaticKeys, fillShortcutList, pressShortcut } from './ui/shortcuts';
import { isLightTheme, onThemeChange, savedLayout, setLayout, setThemeOption } from './ui/theme';
import { getDefaultMeasurements, measurementScales, type AvatarGender } from './sim/avatar';
import { loadAvatar, type LoadedAvatar } from './sim/avatarLoader';
import { computeSkinMatrices, evaluateSkeletalClip } from './sim/skeleton';
import { NedoSolver, type NedoShaderBundle } from './sim/NedoSolver';
import { Viewport3D } from './sim/Viewport3D';
import type { FigureFinishId, StudioSceneId } from './sim/studioScenes';
import { blobToDataUrl, dataUrlToBlob, getReferenceFile, pruneReferenceFiles, putReferenceFile } from './project/referenceStore';
import { loadAutosave, parseProjectJson, saveAutosave, serializeProject } from './project/storage';

interface GarmentTab {
  id: string;
  project: GarmentProject;
  undoStack: string[];
  redoStack: string[];
}

const MAX_UNDO_HISTORY = 60;

function snapshotPatternState(project: GarmentProject): string {
  return JSON.stringify({
    panels: project.panels,
    seams: project.seams,
    selectedPanelId: project.selectedPanelId,
    reference: project.reference,
  });
}

function applyPatternSnapshot(project: GarmentProject, snap: string): void {
  const parsed = JSON.parse(snap) as {
    panels: PatternPanel[];
    seams: GarmentProject['seams'];
    selectedPanelId: string | null;
    reference?: SheetReference;
  };
  project.panels = parsed.panels;
  project.seams = parsed.seams;
  project.selectedPanelId = parsed.selectedPanelId;
  project.reference = parsed.reference;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
  return res.text();
}

function downloadText(filename: string, content: string, mime = 'image/svg+xml'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function normalizePanelFabrics(panels: PatternPanel[], fabrics: FabricPreset[]): void {
  const valid = new Set(fabrics.map((f) => f.id));
  for (const p of panels) {
    if (!valid.has(p.fabricId)) p.fabricId = FALLBACK_FABRIC_ID;
  }
}

function createPresetProject(kind: 'dress' | 'top' | 'blank', fabrics: FabricPreset[]): GarmentProject {
  if (kind === 'blank') {
    return {
      name: 'Untitled Pattern',
      panels: [],
      seams: [],
      fabrics,
      selectedPanelId: null,
      avatarGender: 'female',
      measurements: getDefaultMeasurements('female'),
    };
  }
  const preset = kind === 'top' ? createSimpleTop() : createBodiceALineDress();
  for (const p of preset.panels) p.fabricId = FALLBACK_FABRIC_ID;
  return {
    name: kind === 'top' ? 'Classic Top' : 'Bodice + A-Line Dress',
    panels: preset.panels,
    seams: preset.seams,
    fabrics,
    selectedPanelId: preset.panels[0]?.id ?? null,
    avatarGender: 'female',
    measurements: getDefaultMeasurements('female'),
  };
}

async function main(): Promise<void> {
  const statsEl = document.getElementById('stats-3d')!;
  const canvas3d = document.getElementById('viewport-3d') as HTMLCanvasElement;
  const editorHost = document.getElementById('pattern-editor-host')!;
  const avatarHost = document.getElementById('avatar-panel-host')!;
  const fabricHost = document.getElementById('fabric-panel-host')!;
  const tabsListEl = document.getElementById('tabs-list')!;

  const noticeEl = document.getElementById('notice')!;
  const noticeAction = document.getElementById('notice-action') as HTMLButtonElement;
  const hideNotice = () => {
    noticeEl.hidden = true;
  };
  const showNotice = (msg: string, action?: { label: string; run: () => void }) => {
    document.getElementById('notice-text')!.textContent = msg;
    noticeEl.classList.remove('error');
    noticeEl.hidden = false;
    noticeAction.hidden = !action;
    noticeAction.textContent = action?.label ?? '';
    noticeAction.onclick = () => {
      hideNotice();
      action?.run();
    };
  };
  const showError = (msg: string) => {
    showNotice(msg);
    noticeEl.classList.add('error');
  };
  document.getElementById('notice-close')!.addEventListener('click', hideNotice);

  const setToggle = (el: HTMLElement, on: boolean) => {
    el.classList.toggle('active', on);
    el.setAttribute('aria-pressed', String(on));
  };

  // Dropdown menu wiring (click trigger to toggle, click item or outside to close)
  const dropdowns = Array.from(document.querySelectorAll<HTMLElement>('.dropdown'));
  const setMenuOpen = (d: HTMLElement, open: boolean) => {
    d.classList.toggle('open', open);
    d.querySelector('.menu-trigger')?.setAttribute('aria-expanded', String(open));
  };
  const closeMenus = () => dropdowns.forEach((d) => setMenuOpen(d, false));
  for (const dd of dropdowns) {
    const trigger = dd.querySelector<HTMLButtonElement>('.menu-trigger');
    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = dd.classList.contains('open');
      closeMenus();
      if (!wasOpen) setMenuOpen(dd, true);
    });
    dd.querySelector('.dropdown-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }
  window.addEventListener('click', closeMenus);
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeMenus();
    for (const modal of document.querySelectorAll<HTMLElement>('.modal-backdrop')) modal.hidden = true;
  });

  // Initialize tabs (restore autosave if present)
  let nextTabNum = 1;
  const makeTabId = () => `tab-${nextTabNum++}`;
  const library = loadLibrary();
  const persistLibrary = () => {
    if (!saveLibrary(library)) {
      // Not showError: rebuilding the garment clears errors.
      showNotice('This device could not store your fabrics. Its browser storage may be full. Remove a fabric photo and try again.');
    }
  };
  const saved = loadAutosave();
  // Files of projects that were closed or replaced before this visit.
  pruneReferenceFiles(new Set(saved?.projects.map((p) => p.reference?.fileId))).catch((err) => console.error('Reference storage:', err));
  if (saved) {
    const known = library.length;
    for (const project of saved.projects) {
      adoptProjectFabrics(project, library);
      normalizePanelFabrics(project.panels, project.fabrics);
    }
    if (library.length > known) persistLibrary();
  }
  const initialProjects = saved?.projects ?? [createPresetProject('dress', library)];
  const tabs: GarmentTab[] = initialProjects.map((project) => ({ id: makeTabId(), project, undoStack: [], redoStack: [] }));
  let activeTabId = tabs[saved?.activeIndex ?? 0]!.id;

  const getActiveTab = (): GarmentTab => {
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0]!;
  };

  const getProject = (): GarmentProject => getActiveTab().project;

  function pushUndoState(): void {
    const tab = getActiveTab();
    const snap = snapshotPatternState(tab.project);
    if (tab.undoStack[tab.undoStack.length - 1] === snap) return;
    tab.undoStack.push(snap);
    if (tab.undoStack.length > MAX_UNDO_HISTORY) tab.undoStack.shift();
    tab.redoStack.length = 0;
  }

  const initialProject = getProject();
  let avatarGender: AvatarGender = initialProject.avatarGender ?? 'female';
  const measurementsByGender: Record<AvatarGender, AvatarMeasurements> = {
    female: getDefaultMeasurements('female'),
    male: getDefaultMeasurements('male'),
  };
  if (initialProject.measurements) {
    measurementsByGender[avatarGender] = { ...initialProject.measurements };
  }
  let measurements: AvatarMeasurements = measurementsByGender[avatarGender];

  let device: GPUDevice | null = null;
  let shaders: NedoShaderBundle | null = null;
  let weightsF32: Float32Array | null = null;
  let avatars: Record<AvatarGender, LoadedAvatar> | null = null;
  let viewport: Viewport3D | null = null;
  let solver: NedoSolver | null = null;
  let simPaused = false;
  let simStepsSinceReset = 0;
  /** From this step on, seams and gravity have their full strength. */
  const SEWN_STEPS = 42;

  const qualityConfig = {
    fast: { edgeCm: 3.0, iters: 16 },
    studio: { edgeCm: 2.2, iters: 24 },
    high: { edgeCm: 1.8, iters: 28 },
  } as const;
  let meshEdgeCm = 2.2;
  let nedoIters = 24;

  const base = import.meta.env.BASE_URL;

  if (!navigator.gpu) {
    statsEl.textContent = 'This browser cannot show the 3D view. Drafting still works. For 3D, use a current version of Chrome, Edge or Safari.';
  } else {
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('no usable graphics device');
      device = await adapter.requestDevice();
      device.addEventListener('uncapturederror', (e) => {
        console.error('WebGPU error:', e.error);
        showError(`The 3D view ran into a problem: ${e.error?.message ?? String(e.error)}`);
      });

      const q = '?v=0.3.3';
      const [weightsBuf, physics, collision, common, reduce, encode, update, scale, apply, renderCode, femaleAv, maleAv] = await Promise.all([
        fetch(`${base}weights.bin${q}`).then((r) => r.arrayBuffer()),
        fetchText(`${base}shaders/physics.wgsl${q}`),
        fetchText(`${base}shaders/collision.wgsl${q}`),
        fetchText(`${base}shaders/nedo_common.wgsl${q}`),
        fetchText(`${base}shaders/nedo_reduce.wgsl${q}`),
        fetchText(`${base}shaders/nedo_encode.wgsl${q}`),
        fetchText(`${base}shaders/nedo_update.wgsl${q}`),
        fetchText(`${base}shaders/nedo_scale.wgsl${q}`),
        fetchText(`${base}shaders/nedo_apply.wgsl${q}`),
        fetchText(`${base}shaders/render.wgsl${q}`),
        loadAvatar(base, 'female'),
        loadAvatar(base, 'male'),
      ]);

      weightsF32 = new Float32Array(weightsBuf);
      shaders = { physics, collision, common, reduce, encode, update, scale, apply };
      avatars = { female: femaleAv, male: maleAv };
      viewport = new Viewport3D(device, canvas3d, renderCode);
      viewport.setLoadedAvatarMeshes({ female: femaleAv.mesh, male: maleAv.mesh });
      viewport.rebuildAvatarMesh(avatarGender, measurements);
      viewport.onPanelSelect = (panelIndex) => {
        const project = getProject();
        const panel = project.panels[panelIndex];
        if (panel && project.selectedPanelId !== panel.id) {
          project.selectedPanelId = panel.id;
          syncUI();
        }
      };
      viewport.onPanelArrangeCommit = (panelIndex, move) => {
        const panel = getProject().panels[panelIndex];
        if (!panel) return;
        pushUndoState();
        panel.placement = movePlacement(panel.placement, move);
        syncUI();
        scheduleAutosave();
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      statsEl.textContent = `The 3D view could not start: ${msg}`;
    }
  }

  let remeshTimer: number | null = null;
  let autosaveTimer: number | null = null;
  let autosaveFailed = false;

  function scheduleAutosave(): void {
    if (autosaveTimer !== null) window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      const proj = getProject();
      proj.avatarGender = avatarGender;
      proj.measurements = measurements;
      const stored = saveAutosave({ projects: tabs.map((t) => t.project), activeIndex: tabs.indexOf(getActiveTab()) });
      if (!stored && !autosaveFailed) {
        showNotice('This device could not store your open patterns, so a reload would lose recent changes. Use Save project in the File menu.');
      }
      autosaveFailed = !stored;
    }, 350);
  }

  function currentBodyScales(): [number, number, number, number] {
    const s = measurementScales(avatarGender, measurements);
    return [s.bust, s.waist, s.hip, s.height];
  }

  // Keep the studio floor aligned with the (scaled) avatar feet whenever the
  // avatar gender or body measurements change.
  function syncStudioFloor(): void {
    if (!viewport || !avatars) return;
    const av = avatars[avatarGender];
    viewport.floorY = av.mesh.floorY * currentBodyScales()[3];
  }

  const simToggleBtn = document.getElementById('btn-sim-toggle')!;
  function setSimPaused(paused: boolean): void {
    simPaused = paused;
    simToggleBtn.textContent = simPaused ? 'Continue' : 'Pause';
    syncArranging();
  }

  const fastenBtn = document.getElementById('btn-fasten')!;
  fastenBtn.addEventListener('click', () => {
    pushUndoState();
    const before = closedButtons(getProject().panels);
    setAllOpen(getProject(), closureState(getProject()) === 'closed');
    syncUI();
    scheduleAutosave();
    void updateClosures(before);
  });
  const arrangeBtn = document.getElementById('btn-sim-arrange')!;
  const grabBtn = document.getElementById('btn-grab3d') as HTMLButtonElement;
  /** Pieces can be moved only at their start positions: paused, with no simulation step taken yet. */
  function syncArranging(): void {
    if (!viewport) return;
    const arranging = simPaused && simStepsSinceReset === 0 && solver !== null;
    viewport.arrangeMode = arranging;
    setToggle(arrangeBtn, arranging);
    grabBtn.disabled = arranging; // there is no moving cloth to pull
    if (arranging && viewport.tool === 'grab') setPullCloth(false);
  }

  function setPullCloth(on: boolean): void {
    if (!viewport) return;
    viewport.tool = on ? 'grab' : 'orbit';
    setToggle(grabBtn, on);
    canvas3d.style.cursor = on ? 'crosshair' : 'grab';
  }

  type WorkspaceMode = 'pattern' | 'fit' | 'mannequin' | 'fabrics';
  let mode: WorkspaceMode = 'pattern';
  const garmentVisible = () => mode === 'fit' || mode === 'fabrics';
  /** Set when the garment must be rebuilt the next time it is on screen. */
  let pendingRebuild: { startSim?: boolean; forcePause?: boolean } | null = null;

  function rebuildSimulation(opts: { startSim?: boolean; forcePause?: boolean } = {}): void {
    if (!device || !shaders || !weightsF32 || !viewport || !avatars) return;
    if (!garmentVisible()) {
      pendingRebuild = { ...pendingRebuild, ...opts };
      return;
    }
    pendingRebuild = null;
    const project = getProject();
    viewport.bindSolver(null);
    if (project.panels.length === 0) {
      solver?.destroy();
      solver = null;
      syncArranging();
      statsEl.textContent = 'No pieces yet. Draw one in Pattern.';
      return;
    }
    try {
      const mesh = buildGarmentMesh(project.panels, project.seams, project.fabrics, meshEdgeCm);
      const av = avatars[avatarGender];
      solver?.destroy();
      solver = new NedoSolver(device, shaders, weightsF32, mesh, av.sdf);
      const sc = currentBodyScales();
      viewport.floorY = av.mesh.floorY * sc[3];
      const restSkin = computeSkinMatrices(av.rig, evaluateSkeletalClip('idle', 0));
      viewport.updateBoneMatrices(restSkin.skinMatrices);
      solver.updateLimbCapsules(restSkin.limbCapsules);
      solver.updateSimParams({
        dt: 1 / 140,
        animatedLimbs: false,
        bodyScales: sc,
        floorY: av.mesh.floorY * sc[3],
        invPelvis: restSkin.invPelvisMat,
      });
      viewport.bindSolver(solver);
      simStepsSinceReset = 0;
      if (noticeEl.classList.contains('error')) hideNotice();
      statsEl.textContent = '';

      if (opts.forcePause) {
        setSimPaused(true);
      } else if (opts.startSim) {
        setSimPaused(false);
      } else if (project.seams.length === 0) {
        // Hold unsewn / newly drawn panels floating in place until the user clicks Sew & Fit or Simulate
        setSimPaused(true);
      }
      syncArranging();
    } catch (err) {
      console.error('Mesh/Solver build failed:', err);
      showError(`These pieces could not be sewn: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Open closures or close zippers on the garment as it hangs now, instead of sewing it again from the start.
   * Closing a button does start again: loose fronts can hang in any order, but the buttonhole has to be on top.
   */
  async function updateClosures(buttonsBefore: number): Promise<void> {
    const worn = solver;
    if (!worn || remeshTimer !== null || simStepsSinceReset === 0 || !garmentVisible()) {
      scheduleRemesh();
      return;
    }
    if (closedButtons(getProject().panels) > buttonsBefore) {
      rebuildSimulation({ startSim: true });
      return;
    }
    const cloth = await worn.readPositions().catch(() => null); // fails if the garment is rebuilt meanwhile
    if (!cloth || solver !== worn || remeshTimer !== null) return;
    rebuildSimulation({ startSim: true });
    if (!solver || solver === worn || solver.numVerts * 4 !== cloth.length) return;
    solver.setPositions(cloth);
    simStepsSinceReset = SEWN_STEPS;
    syncArranging();
  }

  function scheduleRemesh(delayMs = 120): void {
    if (remeshTimer !== null) window.clearTimeout(remeshTimer);
    remeshTimer = window.setTimeout(() => {
      remeshTimer = null;
      rebuildSimulation();
    }, delayMs);
  }

  /** The pieces a fabric choice applies to: the selected one, or all of them. */
  function fabricTargets(): PatternPanel[] {
    const project = getProject();
    const sel = project.panels.find((p) => p.id === project.selectedPanelId);
    return sel ? [sel] : project.panels;
  }

  const avatarSelect = document.getElementById('avatar-select') as HTMLSelectElement;
  function renderTabs(): void {
    tabsListEl.innerHTML = '';
    for (const tab of tabs) {
      const el = document.createElement('div');
      el.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
      const label = document.createElement('button');
      label.className = 'btn quiet';
      label.textContent = tab.project.name;
      el.appendChild(label);

      if (tabs.length > 1) {
        const closeBtn = document.createElement('button');
        closeBtn.className = 'btn quiet icon';
        closeBtn.innerHTML = '<svg><use href="#i-close" /></svg>';
        closeBtn.setAttribute('aria-label', `Close ${tab.project.name}`);
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.id);
        });
        el.appendChild(closeBtn);
      }

      el.addEventListener('click', () => {
        if (tab.id !== activeTabId) switchTab(tab.id);
      });
      tabsListEl.appendChild(el);
    }
  }

  function syncUI(): void {
    const project = getProject();
    const sel = project.panels.find((p) => p.id === project.selectedPanelId) ?? null;
    editor2d.setData(project.panels, project.seams, project.fabrics, project.selectedPanelId, project.reference ?? null);
    document.getElementById('btn-sheet')!.hidden = !project.reference;
    if (!project.reference && editor2d.activeTool === 'sheet') setTool('select');
    if (viewport) viewport.selectedPanel = project.panels.findIndex((p) => p.id === project.selectedPanelId);
    avatarPanel.render(avatarGender, measurements);
    fabricPanel.render(library, new Set(fabricTargets().map((p) => p.fabricId)), sel?.name ?? null, project.panels.length);
    const closures = closureState(project);
    fastenBtn.hidden = closures === 'none';
    setToggle(fastenBtn, closures === 'closed');
    renderTabs();
  }

  function switchTab(tabId: string): void {
    activeTabId = tabId;
    const proj = getProject();
    avatarGender = proj.avatarGender ?? 'female';
    measurements = proj.measurements
      ? { ...proj.measurements }
      : { ...measurementsByGender[avatarGender] };
    measurementsByGender[avatarGender] = { ...measurements };
    avatarSelect.value = avatarGender;
    viewport?.rebuildAvatarMesh(avatarGender, measurements);
    syncStudioFloor();
    syncUI();
    scheduleAutosave();
    requestAnimationFrame(() => editor2d.fitToView());
    rebuildSimulation({ startSim: proj.seams.length > 0 });
  }

  function openNewTab(project: GarmentProject): void {
    const known = library.length;
    const outdated = adoptProjectFabrics(project, library);
    if (outdated.length > 0) {
      showNotice(`${outdated.join(', ')} changed after this project was saved. The project now uses the current version.`);
    }
    if (library.length > known) persistLibrary();
    normalizePanelFabrics(project.panels, project.fabrics);
    const tab: GarmentTab = { id: makeTabId(), project, undoStack: [], redoStack: [] };
    tabs.push(tab);
    switchTab(tab.id);
    scheduleAutosave();
  }

  function undo(): void {
    if (editor2d.undoDraftPoint()) return;
    const tab = getActiveTab();
    const prev = tab.undoStack.pop();
    if (!prev) return;
    tab.redoStack.push(snapshotPatternState(tab.project));
    applyPatternSnapshot(tab.project, prev);
    normalizePanelFabrics(tab.project.panels, tab.project.fabrics);
    syncUI();
    scheduleAutosave();
    scheduleRemesh(80);
  }

  function redo(): void {
    const tab = getActiveTab();
    const next = tab.redoStack.pop();
    if (!next) return;
    tab.undoStack.push(snapshotPatternState(tab.project));
    applyPatternSnapshot(tab.project, next);
    normalizePanelFabrics(tab.project.panels, tab.project.fabrics);
    syncUI();
    scheduleAutosave();
    scheduleRemesh(80);
  }

  function closeTab(tabId: string): void {
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const [closed] = tabs.splice(idx, 1);
    showNotice(`Closed ${closed!.project.name}.`, {
      label: 'Undo',
      run: () => {
        tabs.splice(idx, 0, closed!);
        switchTab(closed!.id);
      },
    });
    if (activeTabId === tabId) {
      const next = tabs[Math.max(0, idx - 1)]!;
      switchTab(next.id);
    } else {
      renderTabs();
      scheduleAutosave();
    }
  }

  // Fingers move the view unless this is on; a pen or mouse always edits.
  const FINGER_KEY = 'atelier-3d-finger-editing';
  const fingerBtn = document.getElementById('btn-finger')!;
  let penSeen = false;
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') penSeen = true;
  }, true);
  const setFingerEdits = (on: boolean) => {
    editor2d.fingerEdits = on;
    if (viewport) viewport.fingerEdits = on;
    setToggle(fingerBtn, on);
    localStorage.setItem(FINGER_KEY, on ? '1' : '0');
  };
  const showFingerTip = () => {
    if (penSeen || editor2d.fingerEdits) return;
    showNotice('Fingers move the view. To edit without a pen, turn on finger editing.', {
      label: 'Turn on',
      run: () => setFingerEdits(true),
    });
  };
  fingerBtn.addEventListener('click', () => {
    setFingerEdits(!editor2d.fingerEdits);
    if (editor2d.fingerEdits) hideNotice();
  });

  // 2D Pattern Editor
  const undoBtn = document.getElementById('mi-undo') as HTMLButtonElement;
  const redoBtn = document.getElementById('mi-redo') as HTMLButtonElement;
  const editor2d = new PatternEditor2D(editorHost, {
    onContext(context) {
      actionBar.render(context);
      undoBtn.disabled = getActiveTab().undoStack.length === 0 && context.draftPoints === 0 && !context.curve;
      redoBtn.disabled = getActiveTab().redoStack.length === 0;
    },
    onIgnoredTap: showFingerTip,
    onResizeSheet(sheet) {
      const before = getProject().reference!.scale;
      changeSheet(sheet);
      hideNotice();
      // A big change can push the reference out of view.
      if (sheet.scale > before * 1.5 || sheet.scale < before / 1.5) editor2d.fitToView();
    },
    onSheetError(error) {
      console.error('Reference:', error);
      showNotice('The reference of this project could not be shown. Import the file again.');
    },
    onNoOutlines: () =>
      showNotice('This page has no closed outlines to make pieces from. It may be a scan. Draw over it instead.'),
    onToolDone: () => setTool('select'),
    onSelectPanel(panelId) {
      getProject().selectedPanelId = panelId;
      syncUI();
    },
    onChange(panels, seams, needsRemesh) {
      pushUndoState();
      const project = getProject();
      const buttonsBefore = closedButtons(project.panels);
      project.panels = panels;
      project.seams = seams;
      normalizePanelFabrics(project.panels, project.fabrics);
      syncUI();
      scheduleAutosave();
      if (needsRemesh === 'closures') void updateClosures(buttonsBefore);
      else if (needsRemesh) scheduleRemesh(140);
    },
  });

  // Design and light or dark
  for (const option of ['design', 'appearance'] as const) {
    const select = document.getElementById(`${option}-select`) as HTMLSelectElement;
    const saved = document.documentElement.dataset[option];
    if (Array.from(select.options).some((o) => o.value === saved)) select.value = saved!;
    select.addEventListener('change', () => setThemeOption(option, select.value));
  }
  const applyTheme = () => {
    useLightSeamColors(isLightTheme());
    solver?.recolorSeams();
    editor2d.themeChanged();
  };
  onThemeChange(applyTheme);
  applyTheme();

  const actionMenu = document.getElementById('action-menu')!;
  actionMenu.addEventListener('click', closeMenus);
  const actionBar = new ActionBar(document.getElementById('action-bar')!, actionMenu, editor2d, {
    onPlace: placeSelectedPanel,
    onDuplicate() {
      const project = getProject();
      const sel = project.panels.find((p) => p.id === project.selectedPanelId);
      if (sel) insertPanelCopy(sel);
    },
    onFitCurve(edgeIndex) {
      setTool('curve');
      editor2d.startCurve(edgeIndex);
    },
    onSheetPage: (page) => void showSheetPage(page),
    onSheetHidden: (hidden) => changeSheet({ ...getProject().reference!, hidden }),
    onSheetRemove: () => changeSheet(undefined),
    onSheetSizeRejected: () => showNotice('Enter the length of the line as a number above zero.'),
  });
  const layoutSelect = document.getElementById('layout-select') as HTMLSelectElement;
  layoutSelect.value = savedLayout();
  layoutSelect.addEventListener('change', () => {
    setLayout(layoutSelect.value);
    actionBar.redraw();
  });
  if (viewport) viewport.onIgnoredTouch = showFingerTip;
  setFingerEdits(localStorage.getItem(FINGER_KEY) === '1');

  // Avatar Measurements Panel
  const avatarPanel = new AvatarPanel(avatarHost, {
    onChangeMeasurements(next) {
      measurements = next;
      measurementsByGender[avatarGender] = { ...next };
      getProject().measurements = next;
      viewport?.rebuildAvatarMesh(avatarGender, measurements);
      syncStudioFloor();
      avatarPanel.render(avatarGender, measurements);
      scheduleAutosave();
      rebuildSimulation();
    },
    onResetMeasurements() {
      measurements = getDefaultMeasurements(avatarGender);
      measurementsByGender[avatarGender] = { ...measurements };
      getProject().measurements = measurements;
      viewport?.rebuildAvatarMesh(avatarGender, measurements);
      syncStudioFloor();
      avatarPanel.render(avatarGender, measurements);
      scheduleAutosave();
      rebuildSimulation();
    },
  });

  // Fabric manager
  const applyFabric = (pieces: PatternPanel[], fabricId: string) => {
    if (pieces.every((p) => p.fabricId === fabricId)) return;
    pushUndoState();
    for (const p of pieces) p.fabricId = fabricId;
    scheduleAutosave();
    scheduleRemesh(60);
  };
  const recolorCloth = () => {
    if (!solver) return;
    const { panels } = getProject();
    const colors = new Float32Array(solver.panelIds.length * 4);
    solver.panelIds.forEach((panelIndex, v) => {
      const fabric = library.find((f) => f.id === panels[panelIndex]?.fabricId) ?? library[0]!;
      colors.set([...fabric.color, fabric.sheen], v * 4);
    });
    solver.updateColors(colors);
  };
  const fabricPanel = new FabricPanel(fabricHost, {
    onUse(fabricId) {
      applyFabric(fabricTargets(), fabricId);
      syncUI();
    },
    onCreate(source) {
      const fabric = source
        ? addFabricCopy(library, source, `${source.name} copy`)
        : addFabricCopy(library, { ...library[0]!, color: [0.8, 0.8, 0.78] }, 'New fabric');
      persistLibrary();
      // A copy takes the place of its original on the pieces being worked on, so edits show at once.
      if (source) applyFabric(fabricTargets().filter((p) => p.fabricId === source.id), fabric.id);
      syncUI();
      return fabric.id;
    },
    onEdit(fabric, physical) {
      persistLibrary();
      syncUI();
      const inUse = getProject().panels.some((p) => p.fabricId === fabric.id);
      if (!inUse) return;
      scheduleAutosave();
      if (physical) scheduleRemesh(300);
      else recolorCloth();
    },
    onDelete(fabric) {
      if (isBuiltInFabric(fabric.id)) return;
      const index = library.indexOf(fabric);
      const wearers = tabs.map((tab) => ({
        tab,
        ids: tab.project.panels.filter((p) => p.fabricId === fabric.id).map((p) => p.id),
      }));
      const count = wearers.reduce((sum, w) => sum + w.ids.length, 0);
      const changePieces = (from: string, to: string) => {
        for (const { tab, ids } of wearers) {
          for (const p of tab.project.panels) if (ids.includes(p.id) && p.fabricId === from) p.fabricId = to;
        }
        persistLibrary();
        syncUI();
        scheduleAutosave();
        if (count > 0) scheduleRemesh(60);
      };
      library.splice(index, 1);
      const pieces = count === 1 ? '1 piece now uses' : `${count} pieces now use`;
      showNotice(`Deleted ${fabric.name}.${count > 0 ? ` ${pieces} ${library[0]!.name}.` : ''}`, {
        label: 'Undo',
        run: () => {
          library.splice(index, 0, fabric);
          changePieces(FALLBACK_FABRIC_ID, fabric.id);
        },
      });
      changePieces(fabric.id, FALLBACK_FABRIC_ID);
    },
    onError: showError,
  });

  avatarSelect.value = avatarGender;
  syncUI();
  requestAnimationFrame(() => editor2d.fitToView());
  rebuildSimulation();

  // Tab "+" button
  document.getElementById('btn-add-tab')!.addEventListener('click', () => {
    openNewTab(createPresetProject('blank', library));
  });

  // File Menu actions
  document.getElementById('mi-new-blank')!.addEventListener('click', () => {
    closeMenus();
    openNewTab(createPresetProject('blank', library));
  });
  document.getElementById('mi-new-dress')!.addEventListener('click', () => {
    closeMenus();
    openNewTab(createPresetProject('dress', library));
  });
  document.getElementById('mi-new-top')!.addEventListener('click', () => {
    closeMenus();
    openNewTab(createPresetProject('top', library));
  });

  const svgInput = document.getElementById('svg-file-input') as HTMLInputElement;
  document.getElementById('mi-import-svg')!.addEventListener('click', () => {
    closeMenus();
    svgInput.click();
  });
  svgInput.addEventListener('change', async () => {
    const file = svgInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    const imported = importSvgToPanels(text, FALLBACK_FABRIC_ID);
    if (imported.length > 0) {
      const cleanName = file.name.replace(/\.svg$/i, '') || 'Imported SVG';
      openNewTab({
        name: cleanName,
        panels: imported,
        seams: [],
        fabrics: library,
        selectedPanelId: imported[0]!.id,
        avatarGender,
        measurements: { ...measurements },
      });
    } else {
      showError('That SVG has no closed shapes, so there is nothing to import.');
    }
    svgInput.value = '';
  });

  // Reference file behind the pieces
  function changeSheet(sheet: SheetReference | undefined): void {
    pushUndoState();
    getProject().reference = sheet;
    syncUI();
    scheduleAutosave();
  }

  async function showSheetPage(page: number): Promise<void> {
    const sheet = getProject().reference!;
    try {
      const file = await getReferenceFile(sheet.fileId);
      if (!file) throw new Error('The file is no longer stored on this device');
      const size = await readReferencePage(file, page);
      if (getProject().reference === sheet) changeSheet({ ...sheet, ...size, page });
    } catch (err) {
      console.error('Reference page:', err);
      showNotice('That page could not be read.');
    }
  }

  async function readReferencePage(file: Blob, number: number) {
    const source = await openReference(file);
    try {
      const page = await source.openPage(number);
      return {
        pageWidth: page.width * CM_PER_POINT,
        pageHeight: page.height * CM_PER_POINT,
        pageCount: source.pageCount,
      };
    } finally {
      source.close();
    }
  }

  const referenceInput = document.getElementById('reference-file-input') as HTMLInputElement;
  document.getElementById('mi-import-reference')!.addEventListener('click', () => {
    closeMenus();
    referenceInput.click();
  });
  referenceInput.addEventListener('change', async () => {
    const file = referenceInput.files?.[0];
    referenceInput.value = '';
    if (!file) return;
    const project = getProject();
    let page: Awaited<ReturnType<typeof readReferencePage>>;
    try {
      page = await readReferencePage(file, 1);
    } catch (err) {
      console.error('Reference import:', err);
      const locked = err instanceof Error && err.name === 'PasswordException';
      showNotice(locked ? 'That PDF needs a password. Import a copy without one.' : 'That file could not be read. Use a PDF, an SVG or an image such as PNG or JPG.');
      return;
    }
    let fileId: string;
    try {
      fileId = await putReferenceFile(file);
    } catch (err) {
      console.error('Reference storage:', err);
      showNotice('This device could not store the file. Its browser storage may be full.');
      return;
    }
    if (getProject() !== project) return;
    const points = project.panels.flatMap((p) => p.points.map((pt) => ({ x: pt.x + p.canvasOffset.x, y: pt.y + p.canvasOffset.y })));
    changeSheet({
      fileId,
      name: file.name,
      page: 1,
      ...page,
      scale: 1,
      // To the right of the pieces, level with their top.
      x: points.length > 0 ? Math.max(...points.map((p) => p.x)) + 12 : 0,
      y: points.length > 0 ? Math.max(...points.map((p) => p.y)) : 0,
    });
    if (mode !== 'pattern') setMode('pattern');
    setTool('sheet');
    requestAnimationFrame(() => editor2d.fitToView());
  });

  document.getElementById('mi-export-svg')!.addEventListener('click', () => {
    closeMenus();
    const project = getProject();
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadText(`${slug || 'pattern'}.svg`, exportPanelsToSvg(project.panels));
  });

  // 1:1 Print Export (PDF) modal
  const printModal = document.getElementById('print-modal') as HTMLElement;
  const printPaperSelect = document.getElementById('print-paper-select') as HTMLSelectElement;
  const printMarksEl = document.getElementById('print-marks')!;
  const printMarks = () =>
    new Set(Array.from(printMarksEl.querySelectorAll<HTMLInputElement>(':checked'), (el) => el.value as MarkKind));
  const printSummaryEl = document.getElementById('print-summary') as HTMLElement;
  const printDownloadBtn = document.getElementById('btn-print-download') as HTMLButtonElement;

  const updatePrintSummary = () => {
    const project = getProject();
    const paper = printPaperSelect.value as PaperFormat;
    const plan = planPdfTiles(project.panels, paper, printMarks());
    if (plan.totalPages === 0) {
      printSummaryEl.textContent = 'There are no pieces to print.';
      printDownloadBtn.disabled = true;
    } else {
      const grid = plan.cols === 1 && plan.rows === 1 ? 'single sheet' : `${plan.cols} by ${plan.rows} sheets`;
      printSummaryEl.textContent = `${plan.totalPages} page${plan.totalPages > 1 ? 's' : ''} (${grid}) · ${plan.patternWidthCm.toFixed(1)} × ${plan.patternHeightCm.toFixed(1)} cm`;
      printDownloadBtn.disabled = false;
    }
  };
  const closePrintModal = () => {
    printModal.hidden = true;
  };
  document.getElementById('mi-print-pdf')!.addEventListener('click', () => {
    closeMenus();
    updatePrintSummary();
    printModal.hidden = false;
    printPaperSelect.focus(); // keys must not reach the pieces behind the dialog
  });
  printPaperSelect.addEventListener('change', updatePrintSummary);
  printMarksEl.addEventListener('change', updatePrintSummary);
  document.getElementById('btn-print-close')!.addEventListener('click', closePrintModal);
  document.getElementById('btn-print-cancel')!.addEventListener('click', closePrintModal);
  printModal.addEventListener('click', (e) => {
    if (e.target === printModal) closePrintModal();
  });
  printDownloadBtn.addEventListener('click', () => {
    const project = getProject();
    const paper = printPaperSelect.value as PaperFormat;
    const pdfBytes = exportPanelsToPdf(project.panels, {
      projectName: project.name,
      paper,
      marks: printMarks(),
    });
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug || 'pattern'}-1to1-${paper}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
    closePrintModal();
  });

  const projInput = document.getElementById('proj-file-input') as HTMLInputElement;
  document.getElementById('mi-open-proj')!.addEventListener('click', () => {
    closeMenus();
    projInput.click();
  });
  projInput.addEventListener('change', async () => {
    const file = projInput.files?.[0];
    if (!file) return;
    const parsed = parseProjectJson(await file.text());
    if (parsed) {
      const { reference, referenceFile } = parsed;
      delete parsed.referenceFile;
      if (reference && referenceFile) {
        try {
          reference.fileId = await putReferenceFile(await dataUrlToBlob(referenceFile));
        } catch (err) {
          console.error('Reference storage:', err); // the reference then reports itself missing
        }
      }
      openNewTab(parsed);
    } else {
      showError('That file is not a saved project.');
    }
    projInput.value = '';
  });

  document.getElementById('mi-save-proj')!.addEventListener('click', async () => {
    closeMenus();
    const project = getProject();
    project.avatarGender = avatarGender;
    project.measurements = measurements;
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    let referenceFile: string | undefined;
    if (project.reference) {
      try {
        const file = await getReferenceFile(project.reference.fileId);
        if (!file) throw new Error('The file is no longer stored on this device');
        referenceFile = await blobToDataUrl(file);
      } catch (err) {
        console.error('Reference storage:', err);
        showNotice('The project was saved without its reference, which could not be read.');
      }
    }
    downloadText(`${slug || 'garment'}.atelier.json`, serializeProject({ ...project, referenceFile }), 'application/json');
  });

  document.getElementById('mi-snapshot')!.addEventListener('click', () => {
    closeMenus();
    viewport?.requestSnapshot(`${import.meta.env.VITE_APP_NAME.toLowerCase()}-lookbook.png`);
  });

  // Pattern Menu actions
  function placeSelectedPanel(zone: PlacementZone): void {
    const project = getProject();
    const sel = project.panels.find((p) => p.id === project.selectedPanelId);
    if (!sel) return;
    pushUndoState();
    const { position: { y }, shift } = sel.placement;
    if (zone === 'back') {
      sel.placement = { zone: 'back', position: { x: 0, y, z: -0.22 }, rotationY: Math.PI, curvature: 0.18 };
    } else if (zone === 'left') {
      sel.placement = { zone: 'left', position: { x: 0.26, y, z: 0 }, rotationY: Math.PI / 2, curvature: 0.14 };
    } else if (zone === 'right') {
      sel.placement = { zone: 'right', position: { x: -0.26, y, z: 0 }, rotationY: -Math.PI / 2, curvature: 0.14 };
    } else {
      sel.placement = { zone: 'front', position: { x: 0, y, z: 0.22 }, rotationY: 0, curvature: 0.18 };
    }
    if (shift) sel.placement.shift = shift;
    syncUI();
    scheduleAutosave();
    rebuildSimulation();
  }

  const symBtn = document.getElementById('btn-symmetry')!;
  const pairBtn = document.getElementById('btn-mirror-pair')!;
  const snapBtn = document.getElementById('btn-snap')!;
  const syncEditorToggles = () => {
    setToggle(symBtn, editor2d.isSymmetryEnabled());
    setToggle(pairBtn, editor2d.isMirrorPairEnabled());
    setToggle(snapBtn, editor2d.isSnappingEnabled());
  };
  const toggleSymmetry = () => {
    editor2d.setSymmetry(!editor2d.isSymmetryEnabled());
    syncEditorToggles();
  };
  const toggleMirrorPair = () => {
    editor2d.setMirrorPair(!editor2d.isMirrorPairEnabled());
    syncEditorToggles();
  };
  const toggleSnapping = () => {
    editor2d.setSnapping(!editor2d.isSnappingEnabled());
    syncEditorToggles();
  };
  symBtn.addEventListener('click', toggleSymmetry);
  pairBtn.addEventListener('click', toggleMirrorPair);
  snapBtn.addEventListener('click', toggleSnapping);

  // Sewing marks shown in the 2D view; hidden ones stay on the pieces.
  const MARKS_KEY = 'atelier-3d-marks';
  const markButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#marks-menu [data-mark]'));
  const setShownMarks = (kinds: ReadonlySet<string>) => {
    editor2d.showMarks(new Set(MARK_KINDS.filter((kind) => kinds.has(kind))));
    for (const b of markButtons) setToggle(b, kinds.has(b.dataset.mark!));
    localStorage.setItem(MARKS_KEY, [...kinds].join(' '));
  };
  const shownMarks = new Set((localStorage.getItem(MARKS_KEY) ?? '').split(' ').filter(Boolean));
  for (const b of markButtons) {
    b.addEventListener('click', () => {
      if (!shownMarks.delete(b.dataset.mark!)) shownMarks.add(b.dataset.mark!);
      setShownMarks(shownMarks);
    });
  }
  setShownMarks(shownMarks);

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  document.getElementById('mi-fit2d')!.addEventListener('click', () => editor2d.fitToView());
  document.getElementById('btn-zoom-in')!.addEventListener('click', () => editor2d.zoomBy(1.25));
  document.getElementById('btn-zoom-out')!.addEventListener('click', () => editor2d.zoomBy(0.8));

  // 2D Tool segmented buttons
  const toolGroup = document.getElementById('tool-group')!;
  function setTool(tool: EditorTool): void {
    editor2d.setTool(tool);
    toolGroup.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach((b) => {
      setToggle(b, b.dataset.tool === tool);
    });
  }
  toolGroup.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tool]');
    if (btn?.dataset.tool) setTool(btn.dataset.tool as EditorTool);
  });
  setTool('select');

  // Workspace modes
  const MODE_KEY = 'atelier-3d-mode';
  const workspace = document.getElementById('workspace')!;
  const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#mode-switch [data-mode]'));
  const setMode = (next: WorkspaceMode) => {
    mode = next;
    workspace.dataset.mode = next;
    localStorage.setItem(MODE_KEY, next);
    for (const b of modeButtons) setToggle(b, b.dataset.mode === next);
    if (next === 'fabrics') setTool('select'); // the 2D view is only there to choose a piece
    if (viewport) {
      viewport.bodyOnly = next === 'mannequin';
      syncStatus();
    }
    if (pendingRebuild && garmentVisible()) rebuildSimulation(pendingRebuild);
  };
  function syncStatus(): void {
    statsEl.textContent =
      garmentVisible() && getProject().panels.length === 0 ? 'No pieces yet. Draw one in Pattern.' : '';
  }
  for (const b of modeButtons) b.addEventListener('click', () => setMode(b.dataset.mode as WorkspaceMode));
  const savedMode = localStorage.getItem(MODE_KEY);
  setMode((modeButtons.find((b) => b.dataset.mode === savedMode)?.dataset.mode ?? 'pattern') as WorkspaceMode);

  let copiedPanel: PatternPanel | null = null;
  let pasteSerial = 1;

  function copySelectedPanel(): void {
    const project = getProject();
    const sel = project.panels.find((p) => p.id === project.selectedPanelId);
    if (!sel) return;
    copiedPanel = JSON.parse(JSON.stringify(sel)) as PatternPanel;
  }

  function pastePanel(): void {
    // Keep the clone on the clipboard so repeated pastes keep alternating Front / Back.
    if (copiedPanel) copiedPanel = JSON.parse(JSON.stringify(insertPanelCopy(copiedPanel))) as PatternPanel;
  }

  /** Adds an unsewn copy of `source` to the active project and selects it. */
  function insertPanelCopy(source: PatternPanel): PatternPanel {
    const project = getProject();
    pushUndoState();
    const clone = JSON.parse(JSON.stringify(source)) as PatternPanel;
    clone.id = `panel-copy-${Date.now()}-${pasteSerial++}`;
    delete clone.mirrorId;
    renewButtons(clone, () => `button-copy-${Date.now()}-${pasteSerial++}`);
    clone.name = `${source.name.replace(/\s+Copy(\s+\d+)?$/, '')} Copy`;

    // Place the copy to the right of every panel so it never lands on a neighbour.
    const minX = Math.min(...clone.points.map((pt) => pt.x));
    const rightEdge = Math.max(...project.panels.flatMap((p) => p.points.map((pt) => pt.x + p.canvasOffset.x)));
    if (Number.isFinite(rightEdge - minX)) {
      clone.canvasOffset.x = Math.round((rightEdge + 12 - minX) * 10) / 10;
    }

    const { shift } = clone.placement;
    // Flip Front <-> Back automatically so duplicating a front bodice gives a ready-to-sew back panel
    if (clone.placement.zone === 'front') {
      clone.placement = {
        zone: 'back',
        position: { x: 0, y: clone.placement.position.y, z: -0.22 },
        rotationY: Math.PI,
        curvature: clone.placement.curvature || 0.18,
      };
    } else if (clone.placement.zone === 'back') {
      clone.placement = {
        zone: 'front',
        position: { x: 0, y: clone.placement.position.y, z: 0.22 },
        rotationY: 0,
        curvature: clone.placement.curvature || 0.18,
      };
    }
    if (shift) clone.placement.shift = shift;

    project.panels.push(clone);
    project.selectedPanelId = clone.id;
    normalizePanelFabrics(project.panels, project.fabrics);
    syncUI();
    editor2d.fitToView();
    scheduleAutosave();
    scheduleRemesh(80);
    return clone;
  }

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (document.querySelector('.modal-backdrop:not([hidden])')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'c' && !e.shiftKey) {
        if (getProject().selectedPanelId) {
          e.preventDefault();
          copySelectedPanel();
        }
        return;
      }
      if (k === 'v' && !e.shiftKey) {
        if (copiedPanel) {
          e.preventDefault();
          pastePanel();
        }
        return;
      }
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        redo();
        return;
      }
    }
    if (!e.altKey) pressShortcut(e);
  });

  initChangeList(closeMenus);
  attachStaticKeys();
  fillShortcutList(document.getElementById('shortcut-list')!);
  const shortcutsModal = document.getElementById('shortcuts-modal')!;
  document.getElementById('btn-shortcuts')!.addEventListener('click', () => {
    shortcutsModal.hidden = false;
    document.getElementById('shortcut-list')!.focus(); // so that arrow keys scroll it
  });
  shortcutsModal.addEventListener('click', (e) => {
    if (e.target === shortcutsModal) shortcutsModal.hidden = true;
  });
  document.getElementById('btn-shortcuts-close')!.addEventListener('click', () => {
    shortcutsModal.hidden = true;
  });

  // Studio Menu controls
  avatarSelect.addEventListener('change', () => {
    if (viewport) {
      const nextGender: AvatarGender = avatarSelect.value === 'male' ? 'male' : 'female';
      const changedGender = nextGender !== avatarGender;
      if (changedGender) {
        measurementsByGender[avatarGender] = { ...measurements };
        avatarGender = nextGender;
        measurements = { ...measurementsByGender[nextGender] };
        getProject().avatarGender = nextGender;
        getProject().measurements = measurements;
      } else {
        avatarGender = nextGender;
        getProject().avatarGender = nextGender;
      }
      viewport.rebuildAvatarMesh(avatarGender, measurements);
      syncStudioFloor();
      avatarPanel.render(avatarGender, measurements);
      scheduleAutosave();
      if (changedGender) rebuildSimulation();
    }
  });

  // Studio scene & figure finish selectors
  const sceneSelect = document.getElementById('scene-select') as HTMLSelectElement | null;
  const figureSelect = document.getElementById('figure-select') as HTMLSelectElement | null;
  sceneSelect?.addEventListener('change', () => {
    closeMenus();
    if (viewport) viewport.sceneId = sceneSelect.value as StudioSceneId;
  });
  figureSelect?.addEventListener('change', () => {
    closeMenus();
    if (viewport) viewport.figureFinish = figureSelect.value as FigureFinishId;
  });

  const meshCmInput = document.getElementById('inp-mesh-cm') as HTMLInputElement;
  const nedoItersInput = document.getElementById('inp-nedo-iters') as HTMLInputElement;

  const applyMeshCm = () => {
    const val = Number.parseFloat(meshCmInput.value);
    if (!Number.isFinite(val)) return;
    meshEdgeCm = Math.max(1.0, Math.min(5.0, Math.round(val * 10) / 10));
    meshCmInput.value = meshEdgeCm.toFixed(1);
    scheduleRemesh(180);
  };
  const applyNedoIters = () => {
    const val = Number.parseInt(nedoItersInput.value, 10);
    if (!Number.isFinite(val)) return;
    nedoIters = Math.max(2, Math.min(64, val));
    nedoItersInput.value = String(nedoIters);
  };
  meshCmInput.addEventListener('change', applyMeshCm);
  nedoItersInput.addEventListener('input', applyNedoIters);
  nedoItersInput.addEventListener('change', applyNedoIters);

  const qualitySelect = document.getElementById('quality-select') as HTMLSelectElement;
  qualitySelect.addEventListener('change', () => {
    closeMenus();
    const preset = qualityConfig[qualitySelect.value as 'fast' | 'studio' | 'high'];
    if (preset) {
      meshEdgeCm = preset.edgeCm;
      nedoIters = preset.iters;
      meshCmInput.value = meshEdgeCm.toFixed(1);
      nedoItersInput.value = String(nedoIters);
    }
    rebuildSimulation();
  });

  grabBtn.addEventListener('click', (e) => {
    if (!viewport) return;
    if ((e as PointerEvent).pointerType === 'touch' && viewport.tool !== 'grab') showFingerTip();
    setPullCloth(viewport.tool !== 'grab');
  });

  const heatBtn = document.getElementById('btn-heatmap')!;
  heatBtn.addEventListener('click', () => {
    if (!viewport) return;
    viewport.heatmapMode = !viewport.heatmapMode;
    setToggle(heatBtn, viewport.heatmapMode);
  });

  const seamColorsBtn = document.getElementById('btn-seam-colors')!;
  seamColorsBtn.addEventListener('click', () => {
    if (!viewport) return;
    viewport.showSeamColors = !viewport.showSeamColors;
    setToggle(seamColorsBtn, viewport.showSeamColors);
  });

  const bodyBtn = document.getElementById('btn-show-body')!;
  bodyBtn.addEventListener('click', () => {
    if (!viewport) return;
    viewport.showDressForm = !viewport.showDressForm;
    setToggle(bodyBtn, viewport.showDressForm);
  });

  const turnBtn = document.getElementById('btn-turntable')!;
  turnBtn.addEventListener('click', () => {
    if (!viewport) return;
    viewport.turntable = !viewport.turntable;
    setToggle(turnBtn, viewport.turntable);
  });

  simToggleBtn.addEventListener('click', () => {
    // Pieces moved by hand may cut through each other now; building again puts them in layers.
    if (viewport?.arrangeMode) rebuildSimulation({ startSim: true });
    else setSimPaused(!simPaused);
  });

  arrangeBtn.addEventListener('click', () => rebuildSimulation({ forcePause: true }));
  document.getElementById('btn-sim-reset')!.addEventListener('click', () => rebuildSimulation({ startSim: true }));

  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    btn.addEventListener('click', () => viewport?.lookFrom(btn.dataset.view as 'front' | 'side' | 'back'));
  }

  // Main render & physics loop
  const simStatsEl = document.getElementById('sim-stats')!;
  let lastNow = performance.now();
  let fpsFrames = 0;
  let fpsAccum = 0;

  function frame(now: number): void {
    const dtMs = now - lastNow;
    lastNow = now;
    fpsFrames++;
    fpsAccum += dtMs;

    if (mode !== 'pattern' && device && viewport && avatars) {
      const shown = garmentVisible() ? solver : null;
      const av = avatars[avatarGender];
      const sc = currentBodyScales();
      viewport.floorY = av.mesh.floorY * sc[3];
      const skin = computeSkinMatrices(av.rig, evaluateSkeletalClip('idle', 0));
      viewport.updateBoneMatrices(skin.skinMatrices);

      const enc = device.createCommandEncoder({ label: 'atelier_frame' });
      if (shown && !simPaused) {
        const sewT = Math.min(1.0, (simStepsSinceReset + 1) / 35);
        const gravScale = 0.2 + 0.8 * Math.min(1.0, Math.max(0.0, (simStepsSinceReset - 12) / 30));
        const g = viewport.grab;
        shown.updateLimbCapsules(skin.limbCapsules);
        shown.updateSimParams({
          dt: 1 / 140,
          gravity: 9.81 * gravScale,
          dampingRate: sewT < 1.0 ? 1.8 : 0.7,
          bodyRadius: 0.011,
          bodyStiffness: 2200.0,
          stitchStiffness: 20.0 + 180.0 * sewT,
          friction: 0.65,
          enableDressForm: true,
          enableFloor: true,
          animatedLimbs: false,
          floorY: av.mesh.floorY * sc[3],
          bodyScales: sc,
          grabTarget: g.active ? [g.target[0], g.target[1], g.target[2], g.strength] : [0, 0, 0, 0],
          grabVertexIndex: g.active ? g.vertexIndex : -1,
          poseVel: [0, 0, 0, 0],
          invPelvis: skin.invPelvisMat,
        });
        shown.encodeSubstep(enc, nedoIters);
        simStepsSinceReset++;
      }

      if (shown) {
        shown.encodeNormals(enc);
      }
      viewport.render(enc, shown, dtMs / 1000);
      device.queue.submit([enc.finish()]);
      viewport.flushSnapshotIfPending();
    }

    if (fpsAccum >= 450 && solver) {
      const fps = (fpsFrames * 1000) / fpsAccum;
      simStatsEl.textContent = `${fps.toFixed(0)} frames per second, ${solver.numFaces} triangles`;
      fpsFrames = 0;
      fpsAccum = 0;
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

main().catch((err) => console.error(err));
