// Small pictures of fabrics on the preview object, for lists.
// They are drawn by the 3D view, in the same light, so a fabric looks the same here as on the mannequin.
import { clothLook, edgeThickness, hasSheer } from '../fabric/surface';
import type { FabricPreset } from '../types';
import { hemStrips, makePreviewObject, PREVIEW_FLOOR } from './previewObject';
import type { DrawnCloth, DrawTargets, Viewport3D } from './Viewport3D';

/** In pixels. The width is a multiple of 64, see Viewport3D.readPicture. */
const PICTURE_SIZE = 128;

export class FabricPictures {
  private readonly object = makePreviewObject();
  private readonly cloth: { -readonly [K in keyof DrawnCloth]: DrawnCloth[K] };
  /** What the cloth is set to. */
  private shownLook = '';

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
      flatCorners: indices.length,
      cordBuf: null,
      numCords: 0,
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
          this.draw(wanted, target, samples),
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

  private draw(fabric: FabricPreset, target: GPUTexture, samples: DrawTargets): void {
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
    const { height } = this.object;
    const camera = { yaw: 0.5, pitch: 0.3, dist: height * 1.75, targetY: PREVIEW_FLOOR + height * 0.45 };
    this.viewport.drawFabric(this.cloth, null, camera, target, samples);
  }
}
