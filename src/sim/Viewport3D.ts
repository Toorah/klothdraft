// Atelier 3D — 3D WebGPU Studio Viewport (Orbit + 3D Grab/Pin, Skinned MakeHuman Avatars, Fit Heatmap, PNG Snapshot)
// Changed from upstream Atelier 3D: single-pointer drag tracking, two-finger pan/pinch, seam colours, body-only view,
// pen moves cloth while fingers move the view, sideways panning, front/side/back buttons,
// move and turn handles on the selected piece; the garment can be unbound; buttons, zippers and pins; pictures of the garment for the library;
// a press takes the cloth that is seen under the pointer; pieces can be hidden; wind arrows on the floor;
// smooth edges (multisampling), see-through fabrics and strips along the edges of the pieces; draws a fabric by itself or over a stone.
import { fitColorUniforms } from './fitColors';
import { type AvatarGender } from './avatar';
import { SKINNED_VERTEX_STRIDE } from './avatarLoader';
import type { ShapedBody } from './bodyShape';
import type { NedoSolver } from './NedoSolver';
import { NO_ROTATION, type PieceMove, type Triple } from '../pattern/placement';
import { intersectPlane, PieceGizmo, startHandleDrag, type GizmoView, type Ray, type ScreenPoint } from './gizmo';
import { pickCloth, type PickedCloth, type Triangles } from './pickCloth';
import { PREVIEW_FLOOR } from './previewObject';
import { windDirection } from './wind';
import { TouchPinch } from '../ui/touchPinch';
import {
  getFigureColor,
  packStudioUniforms,
  STUDIO_UNIFORM_BYTES,
  type FigureFinishId,
  type StudioSceneId,
} from './studioScenes';

/** In pixels. The width is a multiple of 64, because rows of 256 bytes can be read back without padding. */
const PICTURE_SIZE = [384, 480] as const;

/** Samples per pixel, which smooth the edges. WebGPU allows 1 or 4. */
const SAMPLES = 4;

export interface DrawTargets {
  color: GPUTexture;
  depth: GPUTexture;
}

/** What is drawn as cloth: the garment, or the object that shows a fabric. */
export type DrawnCloth = Pick<
  NedoSolver,
  | 'posBuf' | 'uvBuf' | 'colorBuf' | 'normalBuf' | 'indexBuf' | 'triangles' | 'sheer'
  | 'flatCorners' | 'cordBuf' | 'numCords' | 'edgeStripBuf' | 'numEdgeStrips' | 'seamLineBuf' | 'numSeamLines'
  | 'closureLineBuf' | 'numClosureLines' | 'buttonBuf' | 'numButtons'
>;

interface ClothGroups {
  main: GPUBindGroup;
  shadow: GPUBindGroup;
}

/** Everything that decides how _draw shows the cloth. */
type DrawnView = Pick<
  Viewport3D,
  | 'yaw' | 'pitch' | 'dist' | 'targetX' | 'targetY' | 'targetZ' | 'floorY'
  | 'sceneId' | 'lightTurn' | 'showDressForm' | 'bodyOnly' | 'showSeamColors' | 'heatmapMode' | 'windFrom'
> & { form: DrawnForm | null };

/** What cloth lies on: the mannequin, or the shape under a sheet of fabric. */
export interface DrawnForm {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  count: number;
  bones: GPUBindGroup;
}

/** Where a fabric is looked at from: at the vertical axis, at a height of targetY. */
export type FabricCamera = Pick<Viewport3D, 'yaw' | 'pitch' | 'dist' | 'targetY'>;

export type Viewport3DTool = 'orbit' | 'grab';

function mat4Perspective(fovy: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovy / 2);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far * nf, -1,
    0, 0, far * near * nf, 0,
  ]);
}

function mat4LookAt(eye: number[], target: number[], up: number[]): Float32Array {
  let zx = eye[0]! - target[0]!, zy = eye[1]! - target[1]!, zz = eye[2]! - target[2]!;
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  let xx = up[1]! * zz - up[2]! * zy;
  let xy = up[2]! * zx - up[0]! * zz;
  let xz = up[0]! * zy - up[1]! * zx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0]! + xy * eye[1]! + xz * eye[2]!),
    -(yx * eye[0]! + yy * eye[1]! + yz * eye[2]!),
    -(zx * eye[0]! + zy * eye[1]! + zz * eye[2]!),
    1,
  ]);
}

function mat4Mul(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r]! * b[c * 4 + 0]! +
        a[1 * 4 + r]! * b[c * 4 + 1]! +
        a[2 * 4 + r]! * b[c * 4 + 2]! +
        a[3 * 4 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

type Camera = Pick<Viewport3D, 'yaw' | 'pitch' | 'dist' | 'targetX' | 'targetY' | 'targetZ'>;
type CameraBasis = Record<'eye' | 'fwd' | 'right' | 'up', [number, number, number]>;

function cameraBasis({ yaw, pitch, dist, targetX, targetY, targetZ }: Camera): CameraBasis {
  const eye: [number, number, number] = [
    dist * Math.cos(pitch) * Math.sin(yaw) + targetX,
    dist * Math.sin(pitch) + targetY,
    dist * Math.cos(pitch) * Math.cos(yaw) + targetZ,
  ];
  let fx = targetX - eye[0], fy = targetY - eye[1], fz = targetZ - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, ry = 0, rz = fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; rz /= rl;
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;
  return { eye, fwd: [fx, fy, fz], right: [rx, ry, rz], up: [ux, uy, uz] };
}

/** From the camera through a place on the screen. */
export function screenRay(camera: Camera, canvas: HTMLCanvasElement, clientX: number, clientY: number): Ray {
  const rect = canvas.getBoundingClientRect();
  const ndcX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
  const ndcY = 1 - ((clientY - rect.top) / Math.max(rect.height, 1)) * 2;
  const aspect = Math.max(rect.width, 1) / Math.max(rect.height, 1);
  const tanHalf = Math.tan(Math.PI / 8);
  const { eye, fwd, right, up } = cameraBasis(camera);
  const dx = fwd[0] + right[0] * ndcX * aspect * tanHalf + up[0] * ndcY * tanHalf;
  const dy = fwd[1] + right[1] * ndcX * aspect * tanHalf + up[1] * ndcY * tanHalf;
  const dz = fwd[2] + right[2] * ndcX * aspect * tanHalf + up[2] * ndcY * tanHalf;
  const dl = Math.hypot(dx, dy, dz) || 1;
  return { origin: eye, dir: [dx / dl, dy / dl, dz / dl] };
}

export class Viewport3D {
  readonly device: GPUDevice;
  readonly canvas: HTMLCanvasElement;
  private context: GPUCanvasContext;
  private camBuf: GPUBuffer;
  private studioBuf: GPUBuffer;
  private boneMatsBuf: GPUBuffer;
  private body: DrawnForm | null = null;
  /** Drawn in place of the mannequin. */
  private form: DrawnForm | null = null;
  /** The body as it is drawn, because it always stands in the pose it was made in. */
  private bodyTriangles: Triangles | null = null;

  // Pipelines
  private clothPipeline: GPURenderPipeline;
  private sheerClothPipeline: GPURenderPipeline;
  private edgeStripPipeline: GPURenderPipeline;
  private cordPipeline: GPURenderPipeline;
  private seamLinePipeline: GPURenderPipeline;
  private buttonPipeline: GPURenderPipeline;
  private staticPipeline: GPURenderPipeline;
  private backdropPipeline: GPURenderPipeline;
  private floorPipeline: GPURenderPipeline;
  private shadowClothPipeline: GPURenderPipeline;
  private shadowStaticPipeline: GPURenderPipeline;

  // Bind group layouts (explicit, so unused bindings never trigger validation errors)
  private bglCloth0: GPUBindGroupLayout;
  private bglShadowCloth0: GPUBindGroupLayout;

  // Bind groups
  private sceneBG: GPUBindGroup; // group 0 for backdrop, floor, static
  private bglBones1: GPUBindGroupLayout;
  private shadowStaticBG: GPUBindGroup;
  private clothGroups = new WeakMap<DrawnCloth, ClothGroups>();

  // Shadow map
  private shadowTex: GPUTexture;
  private shadowSampler: GPUSampler;

  private targets: DrawTargets | null = null;
  private boundSolver: NedoSolver | null = null;

  yaw = 0.36;
  pitch = 0.10;
  dist = 2.15;
  targetY = -0.14;
  avatarGender: AvatarGender = 'female';
  sceneId: StudioSceneId = 'daylight-loft';
  /** How far the lights have gone round the vertical axis (radians). */
  lightTurn = 0;
  figureFinish: FigureFinishId = 'bisque';
  floorY = -0.97;
  showDressForm = true;
  turntable = false;
  heatmapMode = false;
  showSeamColors = true;
  /** Degrees around the vertical axis that the wind comes from, shown by arrows on the floor; null for none. */
  windFrom: number | null = null;
  /** The pieces are held still at their start positions, so they can be moved and turned. */
  arrangeMode = false;
  /** Piece that gets the move and turn handles; -1 for none. */
  selectedPanel = -1;
  /** The garment is hidden, so it cannot be moved either. */
  bodyOnly = false;
  /** Off: fingers only turn the view; the pen or mouse moves pieces and cloth. */
  fingerEdits = false;
  /** Point the camera circles around; two fingers or the middle mouse button move it. */
  targetX = 0;
  targetZ = 0;
  tool: Viewport3DTool = 'orbit';
  onPanelSelect?: (panelIndex: number) => void;
  onPanelArrangeCommit?: (panelIndex: number, move: PieceMove) => void;
  /** A finger touched a handle while fingers only move the view. */
  onIgnoredTouch?: () => void;

  private pendingSnapshot: string | null = null;
  /** The garment whose cloth is being pulled, where it was taken, and how far that is along the pointer's ray. */
  private pulled: { solver: NedoSolver; from: [number, number, number]; depth: number } | null = null;
  private gizmo: PieceGizmo;

  constructor(device: GPUDevice, canvas: HTMLCanvasElement, renderWgsl: string) {
    this.device = device;
    this.canvas = canvas;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Could not initialize WebGPU canvas context');
    this.context = ctx;
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'opaque' });

    const mod = device.createShaderModule({ label: 'atelier_render', code: renderWgsl });

    // ---------------------------------------------------------------------
    // Explicit bind group layouts.
    //
    // With `layout: 'auto'` a pipeline only exposes the bindings its shaders
    // statically reference, which makes it impossible to share bind groups
    // between the backdrop / floor / avatar pipelines. Explicit layouts are
    // allowed to declare bindings the shader does not use, so a single bind
    // group covers every pipeline that shares a slot.
    // ---------------------------------------------------------------------
    const visAll = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;

    const sceneEntries = (): GPUBindGroupLayoutEntry[] => [
      { binding: 0, visibility: visAll, buffer: { type: 'uniform' } }, // cam
      { binding: 1, visibility: visAll, buffer: { type: 'uniform' } }, // studio
      { binding: 2, visibility: visAll, texture: { sampleType: 'depth' } }, // shadow_map
      { binding: 3, visibility: visAll, sampler: { type: 'comparison' } }, // shadow_sampler
    ];
    const clothStorageEntries = (): GPUBindGroupLayoutEntry[] => [
      { binding: 4, visibility: visAll, buffer: { type: 'read-only-storage' } }, // positions
      { binding: 5, visibility: visAll, buffer: { type: 'read-only-storage' } }, // uvs
      { binding: 6, visibility: visAll, buffer: { type: 'read-only-storage' } }, // vert_colors
      { binding: 7, visibility: visAll, buffer: { type: 'read-only-storage' } }, // vert_normals
    ];

    this.bglCloth0 = device.createBindGroupLayout({
      label: 'scene_bgl_cloth0',
      entries: [...sceneEntries(), ...clothStorageEntries()],
    });
    // Shadow passes cannot bind the shadow map they are rendering into, so
    // these layouts only include cam/studio (plus the cloth storage buffer).
    this.bglShadowCloth0 = device.createBindGroupLayout({
      label: 'scene_bgl_shadow_cloth0',
      entries: [
        { binding: 0, visibility: visAll, buffer: { type: 'uniform' } }, // cam
        { binding: 1, visibility: visAll, buffer: { type: 'uniform' } }, // studio (holds light matrix)
        { binding: 4, visibility: visAll, buffer: { type: 'read-only-storage' } }, // positions
      ],
    });
    const bglMain0 = device.createBindGroupLayout({
      label: 'scene_bgl_main0',
      entries: sceneEntries(),
    });
    this.bglBones1 = device.createBindGroupLayout({
      label: 'scene_bgl_bones1',
      entries: [{ binding: 0, visibility: visAll, buffer: { type: 'read-only-storage' } }],
    });
    const bglShadowStatic0 = device.createBindGroupLayout({
      label: 'scene_bgl_shadow_static0',
      entries: [
        { binding: 0, visibility: visAll, buffer: { type: 'uniform' } }, // cam
        { binding: 1, visibility: visAll, buffer: { type: 'uniform' } }, // studio
      ],
    });

    const mainLayout = device.createPipelineLayout({ label: 'studio_main_layout', bindGroupLayouts: [bglMain0] });
    const formLayout = device.createPipelineLayout({ label: 'studio_form_layout', bindGroupLayouts: [bglMain0, this.bglBones1] });
    const clothLayout = device.createPipelineLayout({ label: 'studio_cloth_layout', bindGroupLayouts: [this.bglCloth0] });
    const shadowClothLayout = device.createPipelineLayout({ label: 'studio_shadow_cloth_layout', bindGroupLayouts: [this.bglShadowCloth0] });
    const shadowStaticLayout = device.createPipelineLayout({ label: 'studio_shadow_static_layout', bindGroupLayouts: [bglShadowStatic0, this.bglBones1] });

    const skinnedBuffers: GPUVertexBufferLayout = {
      arrayStride: SKINNED_VERTEX_STRIDE,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'uint8x4' },
        { shaderLocation: 3, offset: 28, format: 'float32x4' },
      ],
    };

    // --- Studio backdrop (full-screen 3 verts, depth always / no depth write) ---
    this.backdropPipeline = device.createRenderPipeline({
      label: 'studio_backdrop',
      layout: mainLayout,
      vertex: { module: mod, entryPoint: 'backdrop_vs' },
      fragment: { module: mod, entryPoint: 'backdrop_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
      multisample: { count: SAMPLES },
    });

    // --- Floor (6 verts, alpha blended, no depth write) ---
    this.floorPipeline = device.createRenderPipeline({
      label: 'studio_floor',
      layout: mainLayout,
      vertex: { module: mod, entryPoint: 'floor_vs' },
      fragment: {
        module: mod,
        entryPoint: 'floor_fs',
        targets: [{
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

    // --- Avatar (skinned, depth-writing) ---
    this.staticPipeline = device.createRenderPipeline({
      label: 'form_render',
      layout: formLayout,
      vertex: {
        module: mod,
        entryPoint: 'static_vs',
        buffers: [skinnedBuffers],
      },
      fragment: { module: mod, entryPoint: 'static_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

    // --- Cloth (storage-buffer driven, depth-writing), and a strip as wide as the fabric is thick along each open edge ---
    // See-through fabrics have their own, because leaving out samples keeps the GPU from skipping hidden cloth.
    const clothPipeline = (entryPoint: string) =>
      device.createRenderPipeline({
        label: 'cloth_render',
        layout: clothLayout,
        vertex: { module: mod, entryPoint: 'cloth_vs' },
        fragment: { module: mod, entryPoint, targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
        multisample: { count: SAMPLES },
      });
    this.clothPipeline = clothPipeline('cloth_fs');
    this.sheerClothPipeline = clothPipeline('cloth_sheer_fs');
    this.edgeStripPipeline = device.createRenderPipeline({
      label: 'edge_strip_render',
      layout: clothLayout,
      vertex: {
        module: mod,
        entryPoint: 'edge_strip_vs',
        buffers: [{
          arrayStride: 12,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'uint32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32' },
          ],
        }],
      },
      fragment: { module: mod, entryPoint: 'edge_strip_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-strip', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

    // --- Cords (a round tube for each stretch) ---
    this.cordPipeline = device.createRenderPipeline({
      label: 'cord_render',
      layout: clothLayout,
      vertex: {
        module: mod,
        entryPoint: 'cord_vs',
        buffers: [{
          arrayStride: 36,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'uint32x4' },
            { shaderLocation: 1, offset: 16, format: 'uint32x4' },
            { shaderLocation: 2, offset: 32, format: 'float32' },
          ],
        }],
      },
      fragment: { module: mod, entryPoint: 'edge_strip_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

    // --- Seam lines (one camera-facing quad per sewn edge segment) ---
    this.seamLinePipeline = device.createRenderPipeline({
      label: 'seam_line_render',
      layout: clothLayout,
      vertex: {
        module: mod,
        entryPoint: 'seam_line_vs',
        buffers: [{
          arrayStride: 12,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'uint32x2' },
            { shaderLocation: 1, offset: 8, format: 'unorm8x4' },
          ],
        }],
      },
      fragment: { module: mod, entryPoint: 'seam_line_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-strip', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
      multisample: { count: SAMPLES },
    });

    // --- Buttons, buttonholes, zipper sliders and pins (one square on the cloth each) ---
    this.buttonPipeline = device.createRenderPipeline({
      label: 'button_render',
      layout: clothLayout,
      vertex: {
        module: mod,
        entryPoint: 'button_vs',
        buffers: [{
          arrayStride: 12,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'uint32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32' },
          ],
        }],
      },
      fragment: { module: mod, entryPoint: 'button_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-strip', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
      multisample: { count: SAMPLES },
    });

    // --- Shadow passes (depth-only, no fragment stage) ---
    this.shadowClothPipeline = device.createRenderPipeline({
      label: 'shadow_cloth',
      layout: shadowClothLayout,
      vertex: { module: mod, entryPoint: 'shadow_cloth_vs' },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 2,
      },
    });

    this.shadowStaticPipeline = device.createRenderPipeline({
      label: 'shadow_static',
      layout: shadowStaticLayout,
      vertex: {
        module: mod,
        entryPoint: 'shadow_static_vs',
        buffers: [skinnedBuffers],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 2,
      },
    });

    this.camBuf = device.createBuffer({
      size: 192, // mat4 (64) + eye_pos (16) + color/heatmap (16) + colours for tight and loose areas (80) + wind (16)
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.studioBuf = device.createBuffer({
      label: 'studio_uniforms',
      size: STUDIO_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // 24 column-major identity mat4x4 bone skinning matrices
    const initBones = new Float32Array(24 * 16);
    for (let b = 0; b < 24; b++) {
      initBones[b * 16 + 0] = 1;
      initBones[b * 16 + 5] = 1;
      initBones[b * 16 + 10] = 1;
      initBones[b * 16 + 15] = 1;
    }
    this.boneMatsBuf = device.createBuffer({
      size: initBones.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.boneMatsBuf, 0, initBones);

    // 1024x1024 depth-only shadow map + comparison sampler.
    this.shadowTex = device.createTexture({
      label: 'shadow_map',
      size: [1024, 1024],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowSampler = device.createSampler({
      label: 'shadow_sampler',
      compare: 'less-equal',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    const shadowView = this.shadowTex.createView();
    this.sceneBG = device.createBindGroup({
      label: 'scene_main_bg',
      layout: bglMain0,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.studioBuf } },
        { binding: 2, resource: shadowView },
        { binding: 3, resource: this.shadowSampler },
      ],
    });
    this.shadowStaticBG = device.createBindGroup({
      label: 'shadow_static_bg',
      layout: bglShadowStatic0,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.studioBuf } },
      ],
    });

    this.gizmo = new PieceGizmo(canvas);
    this._attachControls();
  }

  updateBoneMatrices(skinMatrices: Float32Array): void {
    this.device.queue.writeBuffer(
      this.boneMatsBuf,
      0,
      skinMatrices.buffer,
      skinMatrices.byteOffset,
      Math.min(skinMatrices.byteLength, 24 * 16 * 4),
    );
  }

  setBody({ gender, vertexBytes: vertBytes }: ShapedBody, indices: Uint32Array): void {
    this.avatarGender = gender;

    this.body?.vertices.destroy();
    this.body?.indices.destroy();
    this.body = this._makeForm(vertBytes, indices, this.boneMatsBuf);
    this.bodyTriangles = { positions: new Float32Array(vertBytes.slice().buffer), stride: SKINNED_VERTEX_STRIDE / 4, indices };
  }

  /** `vertexBytes` is laid out as LoadedAvatarMesh.vertexBytes. */
  private _makeForm(vertexBytes: Uint8Array, indices: Uint32Array, bones: GPUBuffer): DrawnForm {
    const buffer = (data: Uint8Array | Uint32Array, usage: number) => {
      const made = this.device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(made, 0, data.buffer, data.byteOffset, data.byteLength);
      return made;
    };
    return {
      vertices: buffer(vertexBytes, GPUBufferUsage.VERTEX),
      indices: buffer(indices, GPUBufferUsage.INDEX),
      count: indices.length,
      bones: this.device.createBindGroup({
        label: 'form_bones_bg',
        layout: this.bglBones1,
        entries: [{ binding: 0, resource: { buffer: bones } }],
      }),
    };
  }

  /** Something else that cloth can lie on, with the surface of the mannequin. Its corners all belong to the first bone. */
  makeForm(vertexBytes: Uint8Array, indices: Uint32Array): DrawnForm {
    const still = this.device.createBuffer({ size: this.boneMatsBuf.size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(still, 0, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    return this._makeForm(vertexBytes, indices, still);
  }

  private _cameraBasis(): CameraBasis {
    return cameraBasis(this);
  }

  private _screenRay(clientX: number, clientY: number): Ray {
    return screenRay(this, this.canvas, clientX, clientY);
  }

  /** The cloth seen under the pointer; `positions` is where the cloth is now. */
  private _pickCloth(ray: Ray, solver: NedoSolver, positions: Float32Array): PickedCloth | null {
    return pickCloth(ray, { positions, stride: 4, indices: solver.triangles }, this.showDressForm ? this.bodyTriangles : null);
  }

  private _gizmoView(): GizmoView {
    const { eye, fwd, right, up } = this._cameraBasis();
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const pxPerSlope = height / 2 / Math.tan(Math.PI / 8);
    const inView = (p: Triple) => {
      const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      const along = (v: Triple) => d[0]! * v[0] + d[1]! * v[1] + d[2]! * v[2];
      return { x: along(right), y: along(up), depth: Math.max(0.05, along(fwd)) };
    };
    return {
      eye,
      toScreen: (p) => {
        const v = inView(p);
        return { x: width / 2 + (v.x / v.depth) * pxPerSlope, y: height / 2 - (v.y / v.depth) * pxPerSlope };
      },
      metresPerPx: (p) => inView(p).depth / Math.max(pxPerSlope, 1),
    };
  }

  /** Average vertex position of the piece that has the handles, or null when there is none. */
  private _gizmoCenter(): Triple | null {
    const solver = this.boundSolver;
    if (!this.arrangeMode || this.bodyOnly || !solver || solver.hidden.has(this.selectedPanel)) return null;
    const positions = solver.getArrangePositions();
    const sum: Triple = [0, 0, 0];
    let count = 0;
    solver.panelIds.forEach((panel, i) => {
      if (panel !== this.selectedPanel) return;
      for (const k of [0, 1, 2] as const) sum[k] += positions[i * 4 + k]!;
      count++;
    });
    return count > 0 ? [sum[0] / count, sum[1] / count, sum[2] / count] : null;
  }

  lookFrom(side: 'front' | 'side' | 'back'): void {
    this.yaw = side === 'front' ? 0 : side === 'side' ? Math.PI / 2 : Math.PI;
    this.pitch = 0.05;
    this.targetX = 0;
    this.targetZ = 0;
    this.targetY = -0.14;
    this.dist = 2.4;
  }

  /** Move the view with a drag of (dx, dy) screen pixels. */
  private _pan(dx: number, dy: number): void {
    const metresPerPx =
      (2 * this.dist * Math.tan(Math.PI / 8)) / Math.max(this.canvas.clientHeight, 1);
    const { right } = this._cameraBasis();
    const limit = (v: number) => Math.max(-0.8, Math.min(0.8, v));
    this.targetX = limit(this.targetX - right[0] * dx * metresPerPx);
    this.targetZ = limit(this.targetZ - right[2] * dx * metresPerPx);
    this.targetY = Math.max(-0.8, Math.min(0.5, this.targetY + dy * metresPerPx));
  }

  private _attachControls(): void {
    const pinch = new TouchPinch();
    let activeId: number | null = null;
    let dragging = false;
    let panMode = false;
    let lastX = 0;
    let lastY = 0;
    let pieceDrag: {
      panelIndex: number;
      base: Float32Array;
      follow: (ray: Ray, at: ScreenPoint) => PieceMove;
      move: PieceMove | null;
    } | null = null;

    const inCanvas = (e: PointerEvent): ScreenPoint => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const hitHandle = (e: PointerEvent) => this.gizmo.hit(inCanvas(e), e.pointerType === 'mouse' ? 9 : 18);
    const restCursor = () => (this.tool === 'grab' ? 'crosshair' : 'grab');

    const endPull = () => {
      this.pulled?.solver.endPull();
      this.pulled = null;
    };

    // Drop the current drag without committing it (a second finger or the pen took over).
    const cancelDrag = () => {
      if (pieceDrag) {
        const { panelIndex, base } = pieceDrag;
        this.boundSolver?.movePanel(panelIndex, base, { rotation: NO_ROTATION, pivot: [0, 0, 0], offset: [0, 0, 0] });
        pieceDrag = null;
        this.gizmo.active = null;
        this.canvas.style.cursor = restCursor();
      }
      dragging = false;
      endPull();
      activeId = null;
    };

    this.canvas.addEventListener('pointerdown', async (e) => {
      const action = pinch.down(e, activeId);
      if (action === 'ignore') return;
      if (activeId !== null) cancelDrag();
      if (action === 'pinch') return;
      activeId = e.pointerId;
      this.canvas.setPointerCapture(e.pointerId);

      const viewOnly = this.bodyOnly || (e.pointerType === 'touch' && !this.fingerEdits);

      if (viewOnly && this.arrangeMode && hitHandle(e)) this.onIgnoredTouch?.();

      // While arranging, dragging a handle moves or turns the selected piece, and dragging a piece moves it freely
      if (
        this.arrangeMode &&
        !viewOnly &&
        e.button === 0 &&
        !e.altKey &&
        !e.shiftKey &&
        this.boundSolver
      ) {
        const solver = this.boundSolver;
        const ray = this._screenRay(e.clientX, e.clientY);
        const positions = solver.getArrangePositions();
        const handle = hitHandle(e);
        const center = this._gizmoCenter();
        if (handle && center) {
          pieceDrag = {
            panelIndex: this.selectedPanel,
            base: positions.slice(),
            follow: startHandleDrag(handle, center, this._gizmoView(), ray, inCanvas(e)),
            move: null,
          };
          this.gizmo.active = handle;
          this.canvas.style.cursor = 'grabbing';
          return;
        }
        const found = this._pickCloth(ray, solver, positions);
        if (found) {
          const { vertex: bestIdx, at: bestPos } = found;
          const panelIndex = solver.panelIds[bestIdx]!;
          // Hanging plane aligns with the dominant horizontal viewing axis (XY from front/back, YZ from side)
          const planeNormal: [number, number, number] =
            Math.abs(Math.cos(this.yaw)) >= Math.abs(Math.sin(this.yaw)) ? [0, 0, 1] : [1, 0, 0];
          const hit = intersectPlane(ray, bestPos, planeNormal) ?? bestPos;
          pieceDrag = {
            panelIndex,
            base: positions.slice(),
            follow: (r) => {
              const to = intersectPlane(r, bestPos, planeNormal) ?? hit;
              return {
                rotation: NO_ROTATION,
                pivot: bestPos,
                offset: [to[0] - hit[0], to[1] - hit[1], to[2] - hit[2]],
              };
            },
            move: null,
          };
          this.onPanelSelect?.(panelIndex);
          this.canvas.style.cursor = 'grabbing';
          return;
        }
      }

      const wantGrab =
        !viewOnly &&
        (this.tool === 'grab' || e.pointerType === 'pen' || e.altKey || e.shiftKey) &&
        e.button === 0 &&
        this.boundSolver;
      if (wantGrab && this.boundSolver) {
        const solver = this.boundSolver;
        const ray = this._screenRay(e.clientX, e.clientY);
        const positions = await solver.readPositions().catch(() => null); // fails if the garment is rebuilt meanwhile
        if (!positions || this.boundSolver !== solver) return;
        const found = this._pickCloth(ray, solver, positions);
        if (found) {
          const { vertex: bestIdx, at: bestPos, depth: bestT } = found;
          if (e.shiftKey) {
            solver.togglePin(bestIdx, bestPos);
            return;
          }
          if (activeId !== e.pointerId) return; // released during readPositions()
          solver.startPull(bestIdx, positions);
          this.pulled = { solver, from: bestPos, depth: bestT };
          return;
        }
      }

      if (activeId !== e.pointerId) return;
      dragging = true;
      panMode = e.button === 1;
      lastX = e.clientX;
      lastY = e.clientY;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const step = pinch.move(e);
      if (step) {
        this.dist = Math.max(0.6, Math.min(3.8, this.dist / step.scale));
        this._pan(step.to.clientX - step.from.clientX, step.to.clientY - step.from.clientY);
        return;
      }
      if (activeId === null && this.arrangeMode && e.pointerType !== 'touch') {
        this.gizmo.active = hitHandle(e);
        this.canvas.style.cursor = this.gizmo.active ? 'pointer' : restCursor();
      }
      if (e.pointerId !== activeId) return;
      if (pieceDrag && this.boundSolver) {
        pieceDrag.move = pieceDrag.follow(this._screenRay(e.clientX, e.clientY), inCanvas(e));
        this.boundSolver.movePanel(pieceDrag.panelIndex, pieceDrag.base, pieceDrag.move);
        return;
      }
      if (this.pulled) {
        const { solver, from, depth } = this.pulled;
        const { origin, dir } = this._screenRay(e.clientX, e.clientY);
        solver.movePull(origin[0] + dir[0] * depth - from[0], origin[1] + dir[1] * depth - from[1], origin[2] + dir[2] * depth - from[2]);
        return;
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (panMode) {
        this._pan(dx, dy);
      } else {
        this.yaw -= dx * 0.008;
        this.pitch = Math.max(-1.1, Math.min(1.1, this.pitch + dy * 0.008));
      }
    });

    const endDrag = (e: PointerEvent) => {
      pinch.up(e);
      if (e.pointerId !== activeId) return;
      activeId = null;
      if (pieceDrag) {
        const { panelIndex, move } = pieceDrag;
        pieceDrag = null;
        this.gizmo.active = null;
        this.canvas.style.cursor = restCursor();
        if (move) this.onPanelArrangeCommit?.(panelIndex, move);
      }
      dragging = false;
      endPull();
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.dist = Math.max(0.6, Math.min(3.8, this.dist * (1 + e.deltaY * 0.001)));
    }, { passive: false });
  }

  /** Pass null before destroying the solver, so taps do not read its cloth any more. */
  bindSolver(solver: NedoSolver | null): void {
    this.pulled = null; // its garment is gone
    this.boundSolver = solver;
  }

  private _groupsOf(cloth: DrawnCloth): ClothGroups {
    const known = this.clothGroups.get(cloth);
    if (known) return known;
    const main = this.device.createBindGroup({
      label: 'cloth_main_bg',
      layout: this.bglCloth0,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.studioBuf } },
        { binding: 2, resource: this.shadowTex.createView() },
        { binding: 3, resource: this.shadowSampler },
        { binding: 4, resource: { buffer: cloth.posBuf } },
        { binding: 5, resource: { buffer: cloth.uvBuf } },
        { binding: 6, resource: { buffer: cloth.colorBuf } },
        { binding: 7, resource: { buffer: cloth.normalBuf } },
      ],
    });
    const shadow = this.device.createBindGroup({
      label: 'cloth_shadow_bg',
      layout: this.bglShadowCloth0,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.studioBuf } },
        { binding: 4, resource: { buffer: cloth.posBuf } },
      ],
    });
    const groups = { main, shadow };
    this.clothGroups.set(cloth, groups);
    return groups;
  }

  requestSnapshot(filename: string): void {
    this.pendingSnapshot = filename;
  }

  private _ensureSize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h || !this.targets) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.targets?.color.destroy();
      this.targets?.depth.destroy();
      this.targets = this.makeTargets(w, h);
    }
  }

  makeTargets(width: number, height: number): DrawTargets {
    const make = (format: GPUTextureFormat) =>
      this.device.createTexture({
        size: [width, height],
        format,
        sampleCount: SAMPLES,
        // Where the browser knows this, a tablet keeps the samples on the chip instead of in memory.
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (GPUTextureUsage.TRANSIENT_ATTACHMENT ?? 0),
      });
    return { color: make(navigator.gpu.getPreferredCanvasFormat()), depth: make('depth24plus') };
  }

  render(encoder: GPUCommandEncoder, solver: NedoSolver | null, dtSec: number): void {
    this._ensureSize();
    if (this.turntable) {
      this.yaw += dtSec * 0.275;
    }

    this.gizmo.update(this._gizmoCenter(), this._gizmoView());
    this._draw(encoder, solver, this.context.getCurrentTexture(), this.targets!);
  }

  /** A picture of the garment, whose corners are at `cloth`, from the same side and in the same light for every pattern. */
  async takePicture(solver: NedoSolver, cloth: Float32Array): Promise<ImageData> {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    cloth.forEach((value, i) => {
      const axis = i % 4;
      if (axis === 3) return;
      min[axis] = Math.min(min[axis]!, value);
      max[axis] = Math.max(max[axis]!, value);
    });
    const size = min.map((low, axis) => max[axis]! - low);
    const [width, height] = PICTURE_SIZE;

    // Such as a pillow: seen from above, without the mannequin. A short top with sleeves is just as flat, but is worn.
    const lies = !this.showDressForm && size[1]! < Math.max(size[0]!, size[2]!) / 2;
    const view: DrawnView = {
      yaw: 0.36,
      pitch: lies ? 0.6 : 0.1,
      dist: 1.35 * Math.max(size[1]!, (Math.hypot(size[0]!, size[2]!) * height) / width) + 0.25,
      targetX: (min[0]! + max[0]!) / 2,
      targetY: (min[1]! + max[1]!) / 2,
      targetZ: (min[2]! + max[2]!) / 2,
      floorY: this.floorY,
      form: null,
      sceneId: 'daylight-loft',
      lightTurn: 0,
      showDressForm: !lies,
      bodyOnly: false,
      showSeamColors: false,
      heatmapMode: false,
      windFrom: null,
    };
    return this.readPicture(width, height, (picture, targets) => {
      const encoder = this.device.createCommandEncoder({ label: 'library_picture' });
      solver.encodeNormals(encoder);
      this._drawView(view, encoder, solver, picture, targets);
      this.device.queue.submit([encoder.finish()]);
    });
  }

  /**
   * Shows a fabric by itself or on `form`, seen from `camera`. Sends off its own commands, so the garment can be drawn
   * before or after it.
   */
  drawFabric(cloth: DrawnCloth, form: DrawnForm | null, camera: FabricCamera, target: GPUTexture, targets: DrawTargets, lightTurn = 0): void {
    const encoder = this.device.createCommandEncoder({ label: 'fabric_preview' });
    const view: DrawnView = {
      ...camera,
      targetX: 0,
      targetZ: 0,
      floorY: PREVIEW_FLOOR,
      form,
      sceneId: this.sceneId,
      lightTurn,
      showDressForm: form !== null,
      bodyOnly: false,
      showSeamColors: false,
      heatmapMode: false,
      windFrom: null,
    };
    this._drawView(view, encoder, cloth, target, targets);
    this.device.queue.submit([encoder.finish()]);
  }

  private _drawView(view: DrawnView, encoder: GPUCommandEncoder, cloth: DrawnCloth, target: GPUTexture, targets: DrawTargets): void {
    const { yaw, pitch, dist, targetX, targetY, targetZ, floorY, form, sceneId, lightTurn, showDressForm, bodyOnly, showSeamColors, heatmapMode, windFrom } = this;
    Object.assign(this, view);
    this._draw(encoder, cloth, target, targets);
    Object.assign(this, { yaw, pitch, dist, targetX, targetY, targetZ, floorY, form, sceneId, lightTurn, showDressForm, bodyOnly, showSeamColors, heatmapMode, windFrom });
  }

  /** Has `draw` make a picture and send off its commands, and reads it back. The width is a multiple of 64, see PICTURE_SIZE. */
  async readPicture(width: number, height: number, draw: (picture: GPUTexture, targets: DrawTargets) => void): Promise<ImageData> {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const picture = this.device.createTexture({
      size: [width, height],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const targets = this.makeTargets(width, height);
    const bytesPerRow = width * 4;
    const pixels = this.device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    draw(picture, targets);
    const encoder = this.device.createCommandEncoder({ label: 'read_picture' });
    encoder.copyTextureToBuffer({ texture: picture }, { buffer: pixels, bytesPerRow }, [width, height]);
    this.device.queue.submit([encoder.finish()]);

    await pixels.mapAsync(GPUMapMode.READ);
    const image = new ImageData(new Uint8ClampedArray(pixels.getMappedRange()).slice(), width, height);
    if (format === 'bgra8unorm') {
      for (let i = 0; i < image.data.length; i += 4) {
        [image.data[i], image.data[i + 2]] = [image.data[i + 2]!, image.data[i]!];
      }
    }
    for (const resource of [picture, targets.color, targets.depth, pixels]) resource.destroy();
    return image;
  }

  private _draw(encoder: GPUCommandEncoder, cloth: DrawnCloth | null, target: GPUTexture, samples: DrawTargets): void {
    const { eye } = this._cameraBasis();
    const groups = cloth && this._groupsOf(cloth);
    const form = this.showDressForm || this.bodyOnly ? (this.form ?? this.body) : null;
    const proj = mat4Perspective(Math.PI / 4, target.width / target.height, 0.02, 20.0);
    const view = mat4LookAt(eye, [this.targetX, this.targetY, this.targetZ], [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    const figureColor = getFigureColor(this.figureFinish);
    const camData = new Float32Array(48);
    camData.set(vp, 0);
    camData.set([eye[0], eye[1], eye[2], 1.0], 16);
    camData.set(
      [figureColor[0], figureColor[1], figureColor[2], this.heatmapMode ? 1.0 : 0.0],
      20,
    );
    camData.set(fitColorUniforms(), 24);
    if (this.windFrom !== null) {
      const [x, , z] = windDirection(this.windFrom);
      camData.set([x, z, 0, 1], 44);
    }
    this.device.queue.writeBuffer(this.camBuf, 0, camData);

    const studioData = packStudioUniforms(this.sceneId, this.figureFinish, this.floorY, this.lightTurn);
    this.device.queue.writeBuffer(
      this.studioBuf,
      0,
      studioData.buffer as ArrayBuffer,
      studioData.byteOffset,
      studioData.byteLength,
    );

    // ------------------------------------------------------------------
    // 1) Shadow map pass (depth-only, 1024x1024 depth32float)
    // ------------------------------------------------------------------
    const shadowPass = encoder.beginRenderPass({
      label: 'shadow_pass',
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowTex.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    if (form) {
      shadowPass.setPipeline(this.shadowStaticPipeline);
      shadowPass.setBindGroup(0, this.shadowStaticBG);
      shadowPass.setBindGroup(1, form.bones);
      shadowPass.setVertexBuffer(0, form.vertices);
      shadowPass.setIndexBuffer(form.indices, 'uint32');
      shadowPass.drawIndexed(form.count);
    }

    if (cloth && groups) {
      shadowPass.setPipeline(this.shadowClothPipeline);
      shadowPass.setBindGroup(0, groups.shadow);
      shadowPass.setIndexBuffer(cloth.indexBuf, 'uint32');
      shadowPass.drawIndexed(cloth.triangles.length);
    }
    shadowPass.end();

    // ------------------------------------------------------------------
    // 2) Main studio pass: backdrop, floor, avatar, cloth
    // ------------------------------------------------------------------
    const rpass = encoder.beginRenderPass({
      label: 'studio_main_pass',
      colorAttachments: [{
        view: samples.color.createView(),
        resolveTarget: target.createView(),
        clearValue: { r: 0.08, g: 0.085, b: 0.105, a: 1.0 },
        loadOp: 'clear',
        storeOp: 'discard',
      }],
      depthStencilAttachment: {
        view: samples.depth.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });

    // Studio backdrop (full-screen triangle, no depth)
    rpass.setPipeline(this.backdropPipeline);
    rpass.setBindGroup(0, this.sceneBG);
    rpass.draw(3);

    // Floor plane (alpha blended over the backdrop)
    rpass.setPipeline(this.floorPipeline);
    rpass.setBindGroup(0, this.sceneBG);
    rpass.draw(6);

    if (form) {
      rpass.setPipeline(this.staticPipeline);
      rpass.setBindGroup(0, this.sceneBG);
      rpass.setBindGroup(1, form.bones);
      rpass.setVertexBuffer(0, form.vertices);
      rpass.setIndexBuffer(form.indices, 'uint32');
      rpass.drawIndexed(form.count);
    }

    if (cloth && groups) {
      rpass.setPipeline(cloth.sheer ? this.sheerClothPipeline : this.clothPipeline);
      rpass.setBindGroup(0, groups.main);
      rpass.setIndexBuffer(cloth.indexBuf, 'uint32');
      rpass.drawIndexed(cloth.flatCorners);

      if (cloth.cordBuf) {
        rpass.setPipeline(this.cordPipeline);
        rpass.setVertexBuffer(0, cloth.cordBuf);
        rpass.draw(288, cloth.numCords); // 6 rings of 8 sides, see cord_vs
      }

      if (cloth.edgeStripBuf) {
        rpass.setPipeline(this.edgeStripPipeline);
        rpass.setVertexBuffer(0, cloth.edgeStripBuf);
        rpass.draw(4, cloth.numEdgeStrips);
      }
      if (this.showSeamColors && cloth.seamLineBuf) {
        rpass.setPipeline(this.seamLinePipeline);
        rpass.setVertexBuffer(0, cloth.seamLineBuf);
        rpass.draw(4, cloth.numSeamLines);
      }
      if (cloth.closureLineBuf) {
        rpass.setPipeline(this.seamLinePipeline);
        rpass.setVertexBuffer(0, cloth.closureLineBuf);
        rpass.draw(4, cloth.numClosureLines);
      }
      if (cloth.buttonBuf) {
        rpass.setPipeline(this.buttonPipeline);
        rpass.setVertexBuffer(0, cloth.buttonBuf);
        rpass.draw(4, cloth.numButtons);
      }
    }

    rpass.end();
  }

  flushSnapshotIfPending(): void {
    if (!this.pendingSnapshot) return;
    const filename = this.pendingSnapshot;
    this.pendingSnapshot = null;
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }
}
