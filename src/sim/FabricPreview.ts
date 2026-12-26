// Shows a fabric on the preview object: a view that turns, and small still pictures for the list.
// It is drawn by the 3D view, in the same light, so a fabric looks the same here as on the mannequin.
import { clothLook, edgeThickness, hasSheer } from '../fabric/surface';
import type { FabricPreset } from '../types';
import { hemStrips, makePreviewObject } from './previewObject';
import type { DrawnCloth, DrawTargets, Viewport3D } from './Viewport3D';

const START_YAW = 0.5;
/** In pixels. The width is a multiple of 64, see Viewport3D.readPicture. */
const PICTURE_SIZE = 128;

export class FabricPreview {
  readonly canvas = document.createElement('canvas');
  turning = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  private readonly object = makePreviewObject();
  private readonly cloth: { -readonly [K in keyof DrawnCloth]: DrawnCloth[K] };
  private readonly context: GPUCanvasContext;
  private targets: DrawTargets | null = null;
  private yaw = START_YAW;
  private dragging = false;
  /** What the cloth is set to, and what the canvas shows, so that nothing is drawn twice. */
  private shownLook = '';
  private shownView = '';

  private pictures = new Map<string, string>();
  private wanted: FabricPreset[] = [];
  private busy = false;

  /** `onPictures` is called when pictures asked for with pictureOf are there. */
  constructor(private readonly viewport: Viewport3D, private readonly onPictures: () => void) {
    const { device } = viewport;
    const { positions, normals, uvs, indices, hem } = this.object;
    const buffer = (data: Float32Array | Uint32Array, usage: number) => {
      const made = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(made, 0, data.buffer, data.byteOffset, data.byteLength);
      return made;
    };
    this.cloth = {
      posBuf: buffer(positions, GPUBufferUsage.STORAGE),
      normalBuf: buffer(normals, GPUBufferUsage.STORAGE),
      uvBuf: buffer(uvs, GPUBufferUsage.STORAGE),
      colorBuf: buffer(new Float32Array(positions.length), GPUBufferUsage.STORAGE),
      indexBuf: buffer(indices, GPUBufferUsage.INDEX),
      triangles: indices,
      sheer: false,
      edgeStripBuf: buffer(hemStrips(this.object, 0), GPUBufferUsage.VERTEX),
      numEdgeStrips: hem.length,
      seamLineBuf: null,
      numSeamLines: 0,
      closureLineBuf: null,
      numClosureLines: 0,
      buttonBuf: null,
      numButtons: 0,
    };

    this.canvas.setAttribute('role', 'img');
    this.context = this.canvas.getContext('webgpu')!;
    this.context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.dragging = true;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.dragging && this.canvas.hasPointerCapture(e.pointerId)) this.yaw -= e.movementX * 0.01;
    });
    this.canvas.addEventListener('lostpointercapture', () => (this.dragging = false));
  }

  /** Called for every screen refresh while the canvas is seen. */
  frame(fabric: FabricPreset, dtSec: number): void {
    if (this.turning && !this.dragging) this.yaw += Math.min(dtSec, 0.1) * 0.55;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    const view = [this.yaw, width, height, this.keyOf(fabric)].join();
    if (view === this.shownView) return;
    this.shownView = view;
    if (!this.targets || this.canvas.width !== width || this.canvas.height !== height) {
      Object.assign(this.canvas, { width, height });
      this.targets?.color.destroy();
      this.targets?.depth.destroy();
      this.targets = this.viewport.makeTargets(width, height);
    }
    this.draw(fabric, this.yaw, this.context.getCurrentTexture(), this.targets);
  }

  /** A small picture as a data URL, or undefined while it is still being made. */
  pictureOf(fabric: FabricPreset): string | undefined {
    const picture = this.pictures.get(this.keyOf(fabric));
    if (picture === undefined) {
      this.wanted.push(fabric);
      void this.takePictures();
    }
    return picture;
  }

  private async takePictures(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await Promise.resolve(); // so that all fabrics of the list are in
      const made = new Map<string, string>();
      for (let fabric = this.wanted.pop(); fabric; fabric = this.wanted.pop()) {
        const key = this.keyOf(fabric);
        if (this.pictures.has(key) || made.has(key)) continue;
        const wanted = fabric;
        const image = await this.viewport.readPicture(PICTURE_SIZE, PICTURE_SIZE, (target, samples) =>
          this.draw(wanted, START_YAW, target, samples),
        );
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = PICTURE_SIZE;
        canvas.getContext('2d')!.putImageData(image, 0, 0);
        made.set(key, canvas.toDataURL('image/webp', 0.85));
      }
      // Dragging a colour makes many that are never seen again.
      if (this.pictures.size > 200) this.pictures.clear();
      for (const [key, picture] of made) this.pictures.set(key, picture);
      if (made.size > 0) this.onPictures();
    } catch (err) {
      console.error('Fabric pictures:', err); // the list goes on showing plain colours
    } finally {
      this.busy = false;
    }
  }

  private keyOf(fabric: FabricPreset): string {
    return [...clothLook(fabric), edgeThickness(fabric), this.viewport.sceneId].join();
  }

  private draw(fabric: FabricPreset, yaw: number, target: GPUTexture, samples: DrawTargets): void {
    const { queue } = this.viewport.device;
    const look = clothLook(fabric);
    const thickness = edgeThickness(fabric);
    const key = [...look, thickness].join();
    if (key !== this.shownLook) {
      this.shownLook = key;
      const colors = new Float32Array(this.object.positions.length);
      for (let i = 0; i < colors.length; i += 4) colors.set(look, i);
      queue.writeBuffer(this.cloth.colorBuf, 0, colors);
      queue.writeBuffer(this.cloth.edgeStripBuf!, 0, hemStrips(this.object, thickness) as Uint32Array<ArrayBuffer>);
      this.cloth.sheer = hasSheer(colors);
    }
    this.viewport.drawObject(this.cloth, this.object.height, yaw, target, samples);
  }
}
