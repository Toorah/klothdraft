// The large view on the Fabrics page: a sheet of the fabric that falls over a stone, simulated like a garment.
// It can be turned, zoomed and pulled, and wind or a steady wiggle keep it moving. It is drawn by the 3D view, in the same light.
import { clothLook } from '../fabric/surface';
import type { Triple } from '../pattern/placement';
import type { FabricPreset } from '../types';
import { TouchPinch } from '../ui/touchPinch';
import { bakeSdf } from './bodySdf';
import type { LoadedAvatarSdf } from './avatarLoader';
import { NedoSolver, type NedoShaderBundle } from './NedoSolver';
import { PREVIEW_FLOOR } from './previewObject';
import { makeSheet, makeStone } from './sheetScene';
import { screenRay, type DrawnForm, type DrawTargets, type FabricCamera, type Viewport3D } from './Viewport3D';
import { pickCloth, type Triangles } from './pickCloth';
import { steadyPush } from './wiggle';
import { windAt } from './wind';

const STEPS_PER_SECOND = 140;
const ROUNDS = 12;
/** As many as the real speed needs on a screen that shows 60 pictures a second. */
const MOST_STEPS = 3;
/** Making a sheet holds the graphics device up for a moment (ms), which says nothing about its speed. */
const MAKING = 1500;
/** With so many pictures still on their way, the device is too slow. */
const MOST_WAITING = 3;
/** After so many pictures in time, it tries one step more again. */
const IN_TIME = 60;
/** So many steps after the last push the cloth hangs still, and is only drawn. */
const SETTLING_STEPS = 10 * STEPS_PER_SECOND;
/** From behind, so that it lifts the cloth off the stone. */
const WIND_FROM = 160;
/** Part of the light wind for garments, which would blow a loose sheet of chiffon off the stone. */
const WIND_PART = 0.8;
/** While a slider moves, the sheet waits this long (ms) before it falls again. */
const EDIT_PAUSE = 250;
const NEAREST = 0.35;
const FARTHEST = 4;

export class FabricSheet {
  readonly canvas = document.createElement('canvas');
  /** The light goes round the sheet, while the view stays where it is. */
  rotateLight = false;
  wind = false;
  wiggle = false;
  /** Dragging pulls the cloth instead of turning the view. A pen always pulls. */
  pull = false;

  private readonly context: GPUCanvasContext;
  private readonly form: DrawnForm;
  private readonly sdf: LoadedAvatarSdf;
  private readonly stone: Triangles;
  private targets: DrawTargets | null = null;
  private solver: NedoSolver | null = null;
  /** The most steps per picture that this device keeps up with. */
  private mostSteps = MOST_STEPS;
  /** Pictures that the graphics device hasn't finished. */
  private waiting = 0;
  private inTime = 0;
  /** Steps that real time is ahead of the cloth. */
  private owed = 0;
  private step = 0;
  /** The step at which something last moved the cloth. */
  private movedAt = 0;
  private wiggleStep = 0;
  private lightTurn = 0;
  private camera = { yaw: 0.45, pitch: 0.12, dist: 1.75, targetY: PREVIEW_FLOOR + 0.55 };

  /** The fabric that the sheet was made of, and the one it has to be made of. */
  private madeOf = '';
  private madeAt = 0;
  private wanted = '';
  private wantedSince = 0;
  private shownLook = '';
  private shownView = '';

  constructor(
    private readonly viewport: Viewport3D,
    private readonly shaders: NedoShaderBundle,
    private readonly weights: Float32Array,
    private readonly halfPrecision: () => boolean,
  ) {
    const stone = makeStone();
    this.form = viewport.makeForm(stone.vertexBytes, stone.indices);
    this.stone = { positions: stone.positions, stride: 3, indices: stone.indices };
    this.sdf = bakeSdf(stone.positions, stone.indices, 64, 96, 56);
    this.canvas.setAttribute('role', 'img');
    this.context = this.canvas.getContext('webgpu')!;
    this.context.configure({ device: viewport.device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
    this.attachControls();
  }

  /** Makes everything larger (above 1) or smaller. */
  zoom(factor: number): void {
    this.camera.dist = Math.min(FARTHEST, Math.max(NEAREST, this.camera.dist / factor));
  }

  /** Hangs the sheet up again, such as after pulling it out of shape, with the light back in its place. */
  reset(): void {
    this.lightTurn = 0;
    this.madeOf = '';
  }

  /** Called for every screen refresh while the page is open. */
  frame(fabric: FabricPreset, dtMs: number): void {
    const now = performance.now();
    if (this.waiting >= MOST_WAITING) {
      if (now - this.madeAt > MAKING) this.mostSteps = Math.max(1, this.mostSteps - 1);
      this.inTime = 0;
      return;
    }
    if (++this.inTime % IN_TIME === 0) this.mostSteps = Math.min(MOST_STEPS, this.mostSteps + 1);
    this.canvas.setAttribute('aria-label', `A sheet of ${fabric.name} over a stone`);
    const cloth = [fabric.density, fabric.triKe, fabric.triKa, fabric.edgeKe, fabric.friction, this.halfPrecision()].join();
    if (cloth !== this.wanted) {
      this.wanted = cloth;
      this.wantedSince = now;
    }
    if (this.wanted !== this.madeOf && (!this.solver || now - this.wantedSince > EDIT_PAUSE)) this.hang(fabric);
    const solver = this.solver!;

    const look = clothLook(fabric);
    if (look.join() !== this.shownLook) {
      this.shownLook = look.join();
      const colors = new Float32Array(solver.numVerts * 4);
      for (let i = 0; i < colors.length; i += 4) colors.set(look, i);
      solver.updateColors(colors);
    }

    if (this.wind || this.wiggle || solver.pulling) this.movedAt = this.step;
    if (!this.wiggle) this.wiggleStep = 0;
    if (this.step - this.movedAt < SETTLING_STEPS) {
      // At its real speed, where the device can.
      this.owed = Math.min(this.mostSteps, this.owed + (dtMs / 1000) * STEPS_PER_SECOND);
      const steps = Math.floor(this.owed);
      this.owed -= steps;
      this.simulate(solver, steps);
    }

    if (this.rotateLight) this.lightTurn += (Math.min(dtMs, 100) / 1000) * 0.55;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    const view = [...Object.values(this.camera), this.lightTurn, width, height, this.step, this.madeOf, this.shownLook, this.viewport.sceneId, this.viewport.figureFinish].join();
    if (view === this.shownView) return;
    this.shownView = view;
    if (!this.targets || this.canvas.width !== width || this.canvas.height !== height) {
      Object.assign(this.canvas, { width, height });
      this.targets?.color.destroy();
      this.targets?.depth.destroy();
      this.targets = this.viewport.makeTargets(width, height);
    }
    this.viewport.drawFabric(solver, this.form, this.seenFrom(), this.context.getCurrentTexture(), this.targets, this.lightTurn);
    this.waiting++;
    void this.viewport.device.queue.onSubmittedWorkDone().then(() => this.waiting--);
  }

  /** In a narrow view the camera stands further off, so that the sheet still fits. */
  private seenFrom(): FabricCamera {
    const { clientWidth, clientHeight } = this.canvas;
    return { ...this.camera, dist: this.camera.dist / Math.min(1, Math.max(clientWidth, 1) / Math.max(clientHeight, 1)) };
  }

  /** Hangs up a new sheet, which then falls. */
  private hang(fabric: FabricPreset): void {
    this.solver?.destroy();
    this.solver = new NedoSolver(this.viewport.device, this.shaders, this.weights, makeSheet(fabric), this.sdf, this.halfPrecision());
    this.madeOf = this.wanted;
    this.madeAt = performance.now();
    this.mostSteps = MOST_STEPS;
    this.shownLook = '';
    this.step = 0;
    this.movedAt = 0;
  }

  private simulate(solver: NedoSolver, steps: number): void {
    const { device } = this.viewport;
    // Each step reads its own settings, so they are sent off one by one.
    for (let i = 0; i < steps; i++) {
      solver.updateSimParams({
        dt: 1 / STEPS_PER_SECOND,
        dampingRate: 0.7,
        bodyRadius: 0.005,
        bodyStiffness: 2200,
        friction: 0.65,
        wiggle: this.wiggle ? steadyPush('strong', this.wiggleStep++) : undefined,
        wind: this.wind ? (windAt('light', WIND_FROM, this.step).map((v) => v * WIND_PART) as Triple) : undefined,
        floorY: PREVIEW_FLOOR,
      });
      const encoder = device.createCommandEncoder({ label: 'fabric_sheet_step' });
      solver.encodeSubstep(encoder, ROUNDS);
      if (i === steps - 1) solver.encodeNormals(encoder);
      device.queue.submit([encoder.finish()]);
      this.step++;
    }
  }

  private attachControls(): void {
    const pinch = new TouchPinch();
    /** While it is not known yet whether the pointer is on the cloth. */
    let waiting = false;
    let dragId: number | null = null;
    /** Where the cloth was taken hold of, and how far from the camera. */
    let pulled: { solver: NedoSolver; from: readonly number[]; depth: number } | null = null;
    const ray = (e: PointerEvent) => screenRay({ ...this.seenFrom(), targetX: 0, targetZ: 0 }, this.canvas, e.clientX, e.clientY);
    const letGo = () => {
      dragId = null;
      pulled?.solver.endPull();
      pulled = null;
    };
    this.canvas.addEventListener('pointerdown', async (e) => {
      const action = pinch.down(e, dragId);
      if (action === 'ignore') return;
      letGo();
      this.canvas.setPointerCapture(e.pointerId);
      if (action === 'pinch') return;
      const solver = this.solver;
      if (solver && e.button === 0 && (this.pull || e.pointerType === 'pen')) {
        const pointer = e.pointerId;
        dragId = pointer;
        waiting = true;
        const positions = await solver.readPositions().catch(() => null); // fails if the sheet is made again meanwhile
        waiting = false;
        if (dragId !== pointer || this.solver !== solver || !positions) return;
        const found = pickCloth(ray(e), { positions, stride: 4, indices: solver.triangles }, this.stone);
        if (!found) return; // beside the cloth, so it turns the view
        solver.startPull(found.vertex, positions);
        pulled = { solver, from: found.at, depth: found.depth };
        return;
      }
      dragId = e.pointerId;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const step = pinch.move(e);
      if (step) {
        this.zoom(step.scale);
        this.lift(step.to.clientY - step.from.clientY);
      } else if (e.pointerId !== dragId || waiting) {
        return;
      } else if (pulled) {
        if (pulled.solver !== this.solver) return;
        const { origin, dir } = ray(e);
        const [x, y, z] = origin.map((o, k) => o + dir[k]! * pulled!.depth - pulled!.from[k]!) as [number, number, number];
        pulled.solver.movePull(x, y, z);
      } else if (e.buttons === 4) {
        this.lift(e.movementY);
      } else {
        this.camera.yaw -= e.movementX * 0.008;
        this.camera.pitch = Math.max(-0.1, Math.min(1.1, this.camera.pitch + e.movementY * 0.008));
      }
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      this.canvas.addEventListener(type, (e) => {
        pinch.up(e);
        if (e.pointerId === dragId) letGo();
      });
    }
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(1 / (1 + e.deltaY * 0.001));
    }, { passive: false });
  }

  /** Moves the picture up or down by so many screen pixels. */
  private lift(pixels: number): void {
    const metresPerPixel = (2 * this.camera.dist * Math.tan(Math.PI / 8)) / Math.max(this.canvas.clientHeight, 1);
    this.camera.targetY = Math.min(PREVIEW_FLOOR + 1.4, Math.max(PREVIEW_FLOOR, this.camera.targetY + pixels * metresPerPixel));
  }
}
