// Changed from upstream Atelier 3D: seam line vertex buffer; pieces can be turned as well as moved; position reads are shared;
// seam lines can be recoloured; cloth layers collide; buttons and zippers; pressure inside closed shapes; hidden pieces;
// pulling moves a patch of cloth; wiggling; wind; half precision for the network where the device has it;
// strips along the edges and see-through fabrics for the picture.
// Atelier 3D — Multi-Panel Garment + Stitch + 3D SDF Texture WebGPU NeDO Solver
import { movePoint, type PieceMove, type Triple } from '../pattern/placement';
import { recolorSeamLines } from '../pattern/seamColors';
import { hasSheer } from '../fabric/surface';
import type { GarmentMeshData } from '../types';
import type { LoadedAvatarSdf } from './avatarLoader';
import { f32ToF16 } from './bodySdf';
import { buildCollisionMesh, type CollisionMesh } from './clothCollision';
import { clothNeighbours, pullWeights } from './clothPull';

const MAX_PARTS = 128;
const INITIAL_SCALE = 1e-4;
const COLLISION_ROUNDS = 10;
const CLOTH_FRICTION = 0.4;
/** Stiffness of all pulled cloth together (N/m). */
const PULL_STIFFNESS = 150;
/** Part of the friction on the body that is left outside the pulled cloth, and while wiggling. */
const PULL_GRIP = 0.3;

export interface NedoShaderBundle {
  physics: string;
  collision: string;
  common: string;
  reduce: string;
  encode: string;
  update: string;
  scale: string;
  apply: string;
}

interface CollisionPass {
  pipeline: GPUComputePipeline;
  groups: [number, GPUBindGroup][];
  workgroups: number;
}

/** Numbers per stretch in GarmentMeshData.cords. */
const CORD_VALUES = 9;

export class NedoSolver {
  readonly device: GPUDevice;
  readonly numVerts: number;
  readonly numFaces: number;
  readonly numHinges: number;
  readonly numStitches: number;
  readonly numParts: number;

  readonly posBuf: GPUBuffer;
  readonly uvBuf: GPUBuffer;
  readonly colorBuf: GPUBuffer;
  readonly normalBuf: GPUBuffer; // aliases inertialBuf (holds smooth normals post-step)
  readonly indexBuf: GPUBuffer;
  /** Three corners per triangle, as in indexBuf. */
  /** Three corners for each triangle that is drawn. */
  triangles: Uint32Array;
  /** Some of the fabric is see-through. */
  readonly sheer: boolean;
  readonly edgeStripBuf: GPUBuffer | null;
  readonly seamLineBuf: GPUBuffer | null;
  readonly closureLineBuf: GPUBuffer | null;
  readonly buttonBuf: GPUBuffer | null;
  numEdgeStrips: number;
  /** How many values of indexBuf to draw as they are; the rest are of cords. */
  flatCorners: number;
  readonly cordBuf: GPUBuffer | null;
  numCords: number;
  numClosureLines: number;
  numButtons: number;
  numSeamLines: number;
  /** Numbers of the pieces that are not drawn, see hidePanels. */
  hidden: ReadonlySet<number> = new Set();
  /** What there is to draw, with hidden pieces. */
  private readonly drawn: Pick<GarmentMeshData, 'indexBuffer' | 'flatCorners' | 'cords' | 'edgeStrips' | 'seamLines' | 'closureLines' | 'buttons'>;

  private simParamsBuf: GPUBuffer;
  private nnParamsBuf: GPUBuffer;
  private velBuf: GPUBuffer;
  private inertialBuf: GPUBuffer;
  private candidateBuf: GPUBuffer;
  private pinTargetsBuf: GPUBuffer;
  private massBuf: GPUBuffer;
  private facesBuf: GPUBuffer;
  private dmInvBuf: GPUBuffer;
  private faceAreaBuf: GPUBuffer;
  private faceMatBuf: GPUBuffer;
  private hingesBuf: GPUBuffer;
  private hingeWeightBuf: GPUBuffer;
  private stitchesBuf: GPUBuffer;
  private vertElemPtrBuf: GPUBuffer;
  private vertElemSlotsBuf: GPUBuffer;
  private elemGradBuf: GPUBuffer;
  private neighborsBuf: GPUBuffer;
  private rowPtrBuf: GPUBuffer;
  private weightsBuf: GPUBuffer;
  /** The same weights for nedo_encode and nedo_update, in half precision if they calculate with that. */
  private layerWeightsBuf: GPUBuffer;
  private gradBuf: GPUBuffer;
  private rawGradBuf: GPUBuffer;
  private lastGradBuf: GPUBuffer;
  private lastUpdateBuf: GPUBuffer;
  private h0Buf: GPUBuffer;
  private vBuf: GPUBuffer;
  private directionBuf: GPUBuffer;
  private poolBuf: GPUBuffer;
  private scalarsBuf: GPUBuffer;

  private pPrepare!: GPUComputePipeline;
  private pVertGrad!: GPUComputePipeline;
  private pStretchGrad!: GPUComputePipeline;
  private pBendGrad!: GPUComputePipeline;
  private pStitchGrad!: GPUComputePipeline;
  private pGatherGrad!: GPUComputePipeline;
  private pFinish!: GPUComputePipeline;
  private pFaceNormals!: GPUComputePipeline;
  private pSmoothNormals!: GPUComputePipeline;
  /** Finding the pairs, the two passes of each solving round, and stopping what would still cross. */
  private contactsBuf!: GPUBuffer;
  private collisionSearch: CollisionPass[] = [];
  private collisionRound: CollisionPass[] = [];
  private collisionLimit: CollisionPass[] = [];
  private pReduce1!: GPUComputePipeline;
  private pReduce2!: GPUComputePipeline;
  private pEncode!: GPUComputePipeline;
  private pUpdate!: GPUComputePipeline;
  private pScale!: GPUComputePipeline;
  private pApply!: GPUComputePipeline;

  private bgPrepare!: GPUBindGroup;
  private bgVertGrad!: GPUBindGroup;
  private bgVertGrad1!: GPUBindGroup;
  private bgFinish1!: GPUBindGroup;
  private sdfTex: GPUTexture | null = null;
  private sdfSampler: GPUSampler;
  private limbCapsulesBuf: GPUBuffer;
  private sdfMin: [number, number, number] = [-0.5, -1.0, -0.3];
  private sdfMax: [number, number, number] = [0.5, 0.7, 0.3];
  private bgStretch0!: GPUBindGroup;
  private bgStretch1!: GPUBindGroup;
  private bgBend0!: GPUBindGroup;
  private bgBend1!: GPUBindGroup;
  private bgBend2!: GPUBindGroup;
  private bgStitch0!: GPUBindGroup;
  private bgStitch1!: GPUBindGroup;
  private bgStitch2!: GPUBindGroup;
  private bgGather0!: GPUBindGroup;
  private bgGather1!: GPUBindGroup;
  private bgGather2!: GPUBindGroup;
  private bgFinish!: GPUBindGroup;
  private bgFaceNorm0!: GPUBindGroup;
  private bgFaceNorm1!: GPUBindGroup;
  private bgSmoothNorm0!: GPUBindGroup;
  private bgSmoothNorm1!: GPUBindGroup;
  private bgSmoothNorm2!: GPUBindGroup;
  private bgRed0!: GPUBindGroup;
  private bgRed1!: GPUBindGroup;
  private bgRed2_0!: GPUBindGroup;
  private bgRed2_1!: GPUBindGroup;
  private bgEnc0!: GPUBindGroup;
  private bgEnc1!: GPUBindGroup;
  private bgUpd0!: GPUBindGroup;
  private bgUpd1!: GPUBindGroup;
  private bgScale0!: GPUBindGroup;
  private bgScale1!: GPUBindGroup;
  private bgApply0!: GPUBindGroup;
  private bgApply1!: GPUBindGroup;

  readonly panelIds: Uint32Array;
  private arrangePositionsCPU: Float32Array;
  private pinTargetsCPU: Float32Array;
  private readonly neighbours: Set<number>[];
  /** How far the pulled cloth should move, and the stiffness for each corner; 0 while nothing is pulled. */
  private pull: [number, number, number, number] = [0, 0, 0, 0];
  private readbackBuf: GPUBuffer;
  private readback: Promise<Float32Array> | null = null;
  private allBuffers: GPUBuffer[] = [];

  constructor(
    device: GPUDevice,
    shaders: NedoShaderBundle,
    weightsF32: Float32Array,
    mesh: GarmentMeshData,
    avatarSdf: LoadedAvatarSdf,
    /** The network then only finds out where to move the cloth less exactly: its position and the forces stay in full precision. */
    halfPrecision = false,
  ) {
    this.device = device;
    this.numVerts = mesh.numVerts;
    this.numFaces = mesh.numFaces;
    this.numHinges = mesh.numHinges;
    this.numStitches = mesh.numStitches;
    this.numParts = Math.min(MAX_PARTS, Math.max(1, Math.ceil(this.numVerts / 128)));

    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;

    this.simParamsBuf = this._emptyBuf(224, U); // 14 x vec4 (includes mat4x4 inv_pelvis)
    this.nnParamsBuf = this._buf(new Uint32Array([this.numVerts, this.numParts, 0, 0]), U);
    this.limbCapsulesBuf = this._emptyBuf(8 * 8 * 4, S); // 16 x vec4 (8 limb capsules)

    this.panelIds = new Uint32Array(mesh.panelIds);
    this.neighbours = clothNeighbours(mesh);
    this.arrangePositionsCPU = new Float32Array(mesh.positions);
    this.posBuf = this._buf(mesh.positions, S);
    this.velBuf = this._buf(mesh.velocities, S);
    this.inertialBuf = this._buf(mesh.positions, S);
    this.normalBuf = this.inertialBuf;
    this.candidateBuf = this._buf(mesh.positions, S);
    this.pinTargetsCPU = new Float32Array(mesh.pinTargets);
    this.pinTargetsBuf = this._buf(mesh.pinTargets, S);
    this.readbackBuf = this._emptyBuf(this.numVerts * 16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    this.uvBuf = this._buf(mesh.uvs, GPUBufferUsage.STORAGE);
    this.colorBuf = this._buf(mesh.vertexColors, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.indexBuf = this._buf(mesh.indexBuffer, GPUBufferUsage.INDEX);
    this.triangles = mesh.indexBuffer;
    this.drawn = mesh;
    this.sheer = hasSheer(mesh.vertexColors);
    this.flatCorners = mesh.flatCorners;
    this.numCords = mesh.cords.length / CORD_VALUES;
    this.cordBuf = this.numCords > 0 ? this._buf(mesh.cords, GPUBufferUsage.VERTEX) : null;
    this.numEdgeStrips = mesh.edgeStrips.length / 3;
    this.edgeStripBuf = this.numEdgeStrips > 0 ? this._buf(mesh.edgeStrips, GPUBufferUsage.VERTEX) : null;
    this.numSeamLines = mesh.seamLines.length / 3;
    this.seamLineBuf = this.numSeamLines > 0 ? this._buf(mesh.seamLines, GPUBufferUsage.VERTEX) : null;
    this.numClosureLines = mesh.closureLines.length / 3;
    this.closureLineBuf = this.numClosureLines > 0 ? this._buf(mesh.closureLines, GPUBufferUsage.VERTEX) : null;
    this.numButtons = mesh.buttons.length / 3;
    this.buttonBuf = this.numButtons > 0 ? this._buf(mesh.buttons, GPUBufferUsage.VERTEX) : null;

    this.massBuf = this._buf(mesh.vertexMass, S);
    const collision = buildCollisionMesh(mesh);
    this.facesBuf = this._buf(collision.faces, S);
    this.dmInvBuf = this._buf(mesh.dmInv, S);
    this.faceAreaBuf = this._buf(mesh.faceArea, S);

    const faceMat = new Float32Array(Math.max(1, this.numFaces) * 4);
    for (let f = 0; f < this.numFaces; f++) {
      faceMat[f * 4 + 0] = mesh.faceMu[f];
      faceMat[f * 4 + 1] = mesh.faceBulk[f];
      faceMat[f * 4 + 2] = mesh.faceSlope[f];
      faceMat[f * 4 + 3] = mesh.faceOutward[f];
    }
    this.faceMatBuf = this._buf(faceMat, S);

    this.hingesBuf = this._buf(mesh.hingesU32, S);
    const hingeRest = new Float32Array(mesh.hingeWeightF32.length * 2);
    mesh.hingeWeightF32.forEach((weight, h) => hingeRest.set([weight, mesh.hingeRestF32[h]!], h * 2));
    this.hingeWeightBuf = this._buf(hingeRest, S);
    this.stitchesBuf = this._buf(mesh.stitchesU32, S);
    this.vertElemPtrBuf = this._buf(mesh.vertElemPtr, S);
    this.vertElemSlotsBuf = this._buf(mesh.vertElemSlots, S);

    const totalElemSlots = Math.max(1, this.numFaces * 3 + this.numHinges * 4 + this.numStitches * 2);
    this.elemGradBuf = this._emptyBuf(totalElemSlots * 16, S);

    this.neighborsBuf = this._buf(mesh.neighbors, S);
    this.rowPtrBuf = this._buf(mesh.rowPtr, S);
    this.weightsBuf = this._buf(weightsF32, GPUBufferUsage.STORAGE);
    this.layerWeightsBuf = halfPrecision
      ? this._buf(Uint16Array.from(weightsF32, f32ToF16), GPUBufferUsage.STORAGE)
      : this.weightsBuf;

    const N = this.numVerts;
    this.gradBuf = this._emptyBuf(N * 3 * 4, S);
    this.rawGradBuf = this._emptyBuf(N * 3 * 4, S);
    this.lastGradBuf = this._emptyBuf(N * 3 * 4, S);
    this.lastUpdateBuf = this._emptyBuf(N * 3 * 4, S);
    this.h0Buf = this._emptyBuf(N * 96 * 4, S);
    this.vBuf = this._emptyBuf(N * 96 * 4, S);
    this.directionBuf = this._emptyBuf(N * 3 * 4, S);
    this.poolBuf = this._emptyBuf(96 * 4, S);

    const initScalars = new Float32Array(4 + 3 * MAX_PARTS);
    const logInit = Math.log(INITIAL_SCALE);
    initScalars[0] = 1.0;
    initScalars[1] = logInit;
    initScalars[2] = logInit;
    initScalars[3] = logInit;
    this.scalarsBuf = this._buf(initScalars, S);

    this.sdfSampler = this.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      addressModeW: 'clamp-to-edge',
    });

    const real = halfPrecision
      ? 'enable f16;\nalias real = f16;\nconst EXP_LIMIT = 10.0;\n'
      : 'alias real = f32;\nconst EXP_LIMIT = 40.0;\n';
    this._createPipelines({ ...shaders, common: real + shaders.common });
    this._createBindGroups();
    this.setAvatarSdf(avatarSdf);
    this._createCollisionPasses(shaders, collision);
  }

  setAvatarSdf(sdf: LoadedAvatarSdf): void {
    this.sdfTex?.destroy();
    this.sdfMin = [...sdf.min];
    this.sdfMax = [...sdf.max];
    this.sdfTex = this.device.createTexture({
      label: 'avatar_sdf_3d',
      size: [sdf.nx, sdf.ny, sdf.nz],
      dimension: '3d',
      format: 'r16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture(
      { texture: this.sdfTex },
      sdf.dataF16.buffer,
      { offset: sdf.dataF16.byteOffset, bytesPerRow: sdf.nx * 2, rowsPerImage: sdf.ny },
      [sdf.nx, sdf.ny, sdf.nz],
    );
    this.bgVertGrad1 = this._bodyGroup(this.pVertGrad);
    this.bgFinish1 = this._bodyGroup(this.pFinish);
    this.bgSmoothNorm1 = this._bodyGroup(this.pSmoothNormals, [
      { binding: 0, resource: { buffer: this.facesBuf } },
      { binding: 4, resource: { buffer: this.elemGradBuf } },
    ]);
  }

  private _bodyGroup(pipeline: GPUComputePipeline, more: GPUBindGroupEntry[] = []): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [
        { binding: 5, resource: this.sdfTex!.createView() },
        { binding: 6, resource: this.sdfSampler },
        { binding: 7, resource: { buffer: this.limbCapsulesBuf } },
        ...more,
      ],
    });
  }

  /** Follow a change of the seam colours without rebuilding the garment. */
  recolorSeams(): void {
    if (!this.seamLineBuf) return;
    recolorSeamLines(this.drawn.seamLines);
    this.hidePanels(this.hidden);
  }

  private _buf(data: ArrayBufferView, usage: GPUBufferUsageFlags): GPUBuffer {
    const byteLen = Math.max(16, Math.ceil(data.byteLength / 4) * 4);
    const buf = this.device.createBuffer({
      size: byteLen,
      usage: usage | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buf, 0, data.buffer, data.byteOffset, data.byteLength);
    this.allBuffers.push(buf);
    return buf;
  }

  private _emptyBuf(byteLen: number, usage: GPUBufferUsageFlags): GPUBuffer {
    const buf = this.device.createBuffer({
      size: Math.max(16, Math.ceil(byteLen / 4) * 4),
      usage,
    });
    this.allBuffers.push(buf);
    return buf;
  }

  private _createPipelines(shaders: NedoShaderBundle): void {
    const mk = (code: string, entryPoint: string, label: string) =>
      this.device.createComputePipeline({
        label,
        layout: 'auto',
        compute: {
          module: this.device.createShaderModule({ label, code }),
          entryPoint,
        },
      });

    const physMod = this.device.createShaderModule({ label: 'physics', code: shaders.physics });
    const mkPhys = (entryPoint: string) =>
      this.device.createComputePipeline({
        label: entryPoint,
        layout: 'auto',
        compute: { module: physMod, entryPoint },
      });

    this.pPrepare = mkPhys('prepare_step');
    this.pVertGrad = mkPhys('vertex_gradient');
    this.pStretchGrad = mkPhys('stretching_gradient');
    this.pBendGrad = mkPhys('bending_gradient');
    this.pStitchGrad = mkPhys('stitch_gradient');
    this.pGatherGrad = mkPhys('gather_elem_grad');
    this.pFinish = mkPhys('finish_step');
    this.pFaceNormals = mkPhys('compute_face_normals');
    this.pSmoothNormals = mkPhys('gather_smooth_normals');

    const redMod = this.device.createShaderModule({
      label: 'nedo_reduce',
      code: shaders.common + '\n' + shaders.reduce,
    });
    this.pReduce1 = this.device.createComputePipeline({
      label: 'nedo_reduce_pass1',
      layout: 'auto',
      compute: { module: redMod, entryPoint: 'nedo_reduce_pass1' },
    });
    this.pReduce2 = this.device.createComputePipeline({
      label: 'nedo_reduce_pass2',
      layout: 'auto',
      compute: { module: redMod, entryPoint: 'nedo_reduce_pass2' },
    });

    this.pEncode = mk(shaders.common + '\n' + shaders.encode, 'nedo_encode', 'nedo_encode');
    this.pUpdate = mk(shaders.common + '\n' + shaders.update, 'nedo_update', 'nedo_update');
    this.pScale = mk(shaders.common + '\n' + shaders.scale, 'nedo_scale_head', 'nedo_scale_head');
    this.pApply = mk(shaders.common + '\n' + shaders.apply, 'nedo_apply_update', 'nedo_apply_update');
  }

  private _bg(pipeline: GPUComputePipeline, group: number, entries: [number, GPUBuffer][]): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(group),
      entries: entries.map(([binding, buffer]) => ({ binding, resource: { buffer } })),
    });
  }

  private _createBindGroups(): void {
    this.bgPrepare = this._bg(this.pPrepare, 0, [
      [0, this.simParamsBuf],
      [1, this.posBuf],
      [2, this.velBuf],
      [3, this.inertialBuf],
      [4, this.candidateBuf],
      [5, this.pinTargetsBuf],
    ]);
    this.bgVertGrad = this._bg(this.pVertGrad, 0, [
      [0, this.simParamsBuf],
      [1, this.posBuf],
      [3, this.inertialBuf],
      [4, this.candidateBuf],
      [5, this.pinTargetsBuf],
      [6, this.massBuf],
      [7, this.gradBuf],
    ]);
    this.bgStretch0 = this._bg(this.pStretchGrad, 0, [
      [0, this.simParamsBuf],
      [2, this.velBuf],
      [4, this.candidateBuf],
    ]);
    this.bgStretch1 = this._bg(this.pStretchGrad, 1, [
      [0, this.facesBuf],
      [1, this.dmInvBuf],
      [2, this.faceAreaBuf],
      [3, this.faceMatBuf],
      [4, this.elemGradBuf],
    ]);
    this.bgBend0 = this._bg(this.pBendGrad, 0, [
      [0, this.simParamsBuf],
      [4, this.candidateBuf],
    ]);
    this.bgBend1 = this._bg(this.pBendGrad, 1, [[4, this.elemGradBuf]]);
    this.bgBend2 = this._bg(this.pBendGrad, 2, [
      [0, this.hingesBuf],
      [1, this.hingeWeightBuf],
    ]);
    this.bgStitch0 = this._bg(this.pStitchGrad, 0, [
      [0, this.simParamsBuf],
      [4, this.candidateBuf],
    ]);
    this.bgStitch1 = this._bg(this.pStitchGrad, 1, [[4, this.elemGradBuf]]);
    this.bgStitch2 = this._bg(this.pStitchGrad, 2, [[2, this.stitchesBuf]]);
    this.bgGather0 = this._bg(this.pGatherGrad, 0, [
      [0, this.simParamsBuf],
      [7, this.gradBuf],
    ]);
    this.bgGather1 = this._bg(this.pGatherGrad, 1, [[4, this.elemGradBuf]]);
    this.bgGather2 = this._bg(this.pGatherGrad, 2, [
      [3, this.vertElemPtrBuf],
      [4, this.vertElemSlotsBuf],
    ]);
    this.bgFinish = this._bg(this.pFinish, 0, [
      [0, this.simParamsBuf],
      [1, this.posBuf],
      [2, this.velBuf],
      [4, this.candidateBuf],
    ]);
    this.bgFaceNorm0 = this._bg(this.pFaceNormals, 0, [
      [0, this.simParamsBuf],
      [1, this.posBuf],
    ]);
    this.bgFaceNorm1 = this._bg(this.pFaceNormals, 1, [
      [0, this.facesBuf],
      [1, this.dmInvBuf],
      [4, this.elemGradBuf],
    ]);
    this.bgSmoothNorm0 = this._bg(this.pSmoothNormals, 0, [
      [0, this.simParamsBuf],
      [1, this.posBuf],
      [3, this.inertialBuf],
    ]);
    this.bgSmoothNorm2 = this._bg(this.pSmoothNormals, 2, [
      [3, this.vertElemPtrBuf],
      [4, this.vertElemSlotsBuf],
    ]);

    this.bgRed0 = this._bg(this.pReduce1, 0, [[0, this.nnParamsBuf]]);
    this.bgRed1 = this._bg(this.pReduce1, 1, [
      [0, this.gradBuf],
      [1, this.pinTargetsBuf],
      [2, this.rawGradBuf],
      [3, this.scalarsBuf],
      [4, this.poolBuf],
    ]);
    this.bgRed2_0 = this._bg(this.pReduce2, 0, [[0, this.nnParamsBuf]]);
    this.bgRed2_1 = this._bg(this.pReduce2, 1, [[3, this.scalarsBuf]]);

    this.bgEnc0 = this._bg(this.pEncode, 0, [[0, this.nnParamsBuf]]);
    this.bgEnc1 = this._bg(this.pEncode, 1, [
      [0, this.rawGradBuf],
      [1, this.lastGradBuf],
      [2, this.lastUpdateBuf],
      [3, this.pinTargetsBuf],
      [4, this.scalarsBuf],
      [5, this.layerWeightsBuf],
      [6, this.h0Buf],
      [7, this.vBuf],
    ]);

    this.bgUpd0 = this._bg(this.pUpdate, 0, [[0, this.nnParamsBuf]]);
    this.bgUpd1 = this._bg(this.pUpdate, 1, [
      [0, this.vBuf],
      [1, this.neighborsBuf],
      [2, this.rowPtrBuf],
      [3, this.h0Buf],
      [4, this.layerWeightsBuf],
      [5, this.poolBuf],
      [6, this.directionBuf],
    ]);

    this.bgScale0 = this._bg(this.pScale, 0, [[0, this.nnParamsBuf]]);
    this.bgScale1 = this._bg(this.pScale, 1, [
      [0, this.poolBuf],
      [1, this.weightsBuf],
      [2, this.scalarsBuf],
    ]);

    this.bgApply0 = this._bg(this.pApply, 0, [[0, this.nnParamsBuf]]);
    this.bgApply1 = this._bg(this.pApply, 1, [
      [0, this.directionBuf],
      [1, this.scalarsBuf],
      [2, this.candidateBuf],
      [3, this.pinTargetsBuf],
      [4, this.rawGradBuf],
      [5, this.lastGradBuf],
      [6, this.lastUpdateBuf],
    ]);
  }

  updateColors(vertexColors: Float32Array): void {
    this.device.queue.writeBuffer(this.colorBuf, 0, vertexColors.buffer, vertexColors.byteOffset, vertexColors.byteLength);
  }

  private _createCollisionPasses(shaders: NedoShaderBundle, mesh: CollisionMesh): void {
    const S = GPUBufferUsage.STORAGE;
    const tableSize = 2 ** Math.ceil(Math.log2(this.numFaces * 2 + 64));
    const maxContacts = this.numVerts * 24;
    const settings = new ArrayBuffer(32);
    new Uint32Array(settings).set([mesh.numEdges, tableSize - 1, maxContacts]);
    new Float32Array(settings).set(
      [mesh.cellSize, mesh.thickness, mesh.margin, mesh.margin / 2, CLOTH_FRICTION], 3,
    );
    const group0 = [
      this.simParamsBuf, this.posBuf, this.velBuf, this.inertialBuf,
      this.candidateBuf, this.pinTargetsBuf, this.massBuf, this.gradBuf,
    ];
    const group3 = [
      this._buf(new Uint8Array(settings), GPUBufferUsage.UNIFORM),
      this._buf(mesh.edges, S),
      this._buf(mesh.weld, S),
      this._emptyBuf((tableSize + this.numFaces) * 4, S),
      this.contactsBuf = this._emptyBuf(16 + maxContacts * 64, S | GPUBufferUsage.COPY_SRC),
      this._emptyBuf(this.numVerts * 16, S),
      this._emptyBuf(this.numVerts * 4, S),
      this._emptyBuf(this.numVerts * 4, S),
    ];
    const module = this.device.createShaderModule({
      label: 'collision',
      code: shaders.physics + '\n' + shaders.collision,
    });
    const pass = (entryPoint: string, count: number, bindings0: number[], bindings3: number[], bindsFaces = false): CollisionPass => {
      const pipeline = this.device.createComputePipeline({ label: entryPoint, layout: 'auto', compute: { module, entryPoint } });
      const groups: [number, GPUBindGroup][] = [];
      if (bindings0.length > 0) groups.push([0, this._bg(pipeline, 0, bindings0.map((b) => [b, group0[b]!]))]);
      if (bindsFaces) groups.push([1, this._bg(pipeline, 1, [[0, this.facesBuf]])]);
      if (bindings3.length > 0) groups.push([3, this._bg(pipeline, 3, bindings3.map((b) => [b, group3[b]!]))]);
      return { pipeline, groups, workgroups: Math.ceil(count / 64) };
    };
    const withBody = (p: CollisionPass, bindsFaces = false): CollisionPass => ({
      ...p,
      groups: [...p.groups, [1, this._bodyGroup(p.pipeline, bindsFaces ? [{ binding: 0, resource: { buffer: this.facesBuf } }] : [])]],
    });
    this.collisionSearch = [
      pass('collide_clear_grid', tableSize, [], [0, 3, 4]),
      withBody(pass('collide_prepare', this.numVerts, [0, 1, 4], [0, 6, 7])),
      pass('collide_fill_grid', this.numFaces, [0, 1], [0, 3], true),
      pass('collide_find_cuts', mesh.numEdges, [1], [0, 1, 2, 3, 4, 6], true),
      pass('collide_find_vertex_pairs', this.numVerts, [0, 1, 4], [0, 2, 3, 4, 6], true),
      pass('collide_find_edge_pairs', mesh.numEdges, [1, 4], [0, 1, 2, 3, 4, 6], true),
    ];
    this.collisionRound = [
      pass('collide_solve', maxContacts, [1, 4, 5, 6], [0, 4, 5]),
      withBody(pass('collide_faces_with_body', this.numFaces, [0, 4, 5], [5]), true),
      withBody(pass('collide_apply', this.numVerts, [0, 4], [5])),
    ];
    this.collisionLimit = [
      pass('collide_limit', maxContacts, [1, 4], [0, 4, 7]),
      pass('collide_shorten', this.numVerts, [0, 1, 4], [7]),
    ];
  }

  private _encodeCollision(pass: GPUComputePassEncoder): void {
    const rounds = Array.from({ length: COLLISION_ROUNDS }, () => this.collisionRound).flat();
    for (const { pipeline, groups, workgroups } of [...this.collisionSearch, ...rounds, ...this.collisionLimit]) {
      pass.setPipeline(pipeline);
      for (const [index, group] of groups) pass.setBindGroup(index, group);
      pass.dispatchWorkgroups(workgroups);
    }
  }

  /** Current cloth positions. Overlapping calls share one read, because the buffer can only be mapped once. */
  readPositions(): Promise<Float32Array> {
    this.readback ??= this._readPositions().finally(() => {
      this.readback = null;
    });
    return this.readback;
  }

  /** Take over the cloth of a solver with the same corners, at rest. */
  setPositions(positions: Float32Array): void {
    this.device.queue.writeBuffer(this.posBuf, 0, positions as Float32Array<ArrayBuffer>);
  }

  private async _readPositions(): Promise<Float32Array> {
    const enc = this.device.createCommandEncoder({ label: 'readback_pos' });
    enc.copyBufferToBuffer(this.posBuf, 0, this.readbackBuf, 0, this.numVerts * 16);
    this.device.queue.submit([enc.finish()]);
    await this.readbackBuf.mapAsync(GPUMapMode.READ);
    const copy = new Float32Array(this.readbackBuf.getMappedRange()).slice();
    this.readbackBuf.unmap();
    return copy;
  }

  togglePin(vertexIndex: number, worldPos: [number, number, number]): boolean {
    if (vertexIndex < 0 || vertexIndex >= this.numVerts) return false;
    const off = vertexIndex * 4;
    const wasPinned = this.pinTargetsCPU[off + 3]! > 0.5;
    this.pinTargetsCPU[off + 0] = worldPos[0];
    this.pinTargetsCPU[off + 1] = worldPos[1];
    this.pinTargetsCPU[off + 2] = worldPos[2];
    this.pinTargetsCPU[off + 3] = wasPinned ? 0.0 : 1.0;
    this.device.queue.writeBuffer(this.pinTargetsBuf, off * 4, this.pinTargetsCPU.buffer, off * 4, 16);
    return !wasPinned;
  }

  /** Take hold of the cloth around a corner. `positions` is where the cloth is now. */
  startPull(vertexIndex: number, positions: Float32Array): void {
    const targets = new Float32Array(this.pinTargetsCPU);
    let total = 0;
    for (const [v, weight] of pullWeights(this.neighbours, positions, vertexIndex)) {
      if (targets[v * 4 + 3]! > 0.5) continue; // pinned
      targets.set(positions.subarray(v * 4, v * 4 + 3), v * 4);
      targets[v * 4 + 3] = weight / 2;
      total += weight * weight;
    }
    if (total === 0) return;
    this.device.queue.writeBuffer(this.pinTargetsBuf, 0, targets);
    this.pull = [0, 0, 0, PULL_STIFFNESS / total];
  }

  /** Move the held cloth this far from where it was taken. */
  movePull(x: number, y: number, z: number): void {
    this.pull = [x, y, z, this.pull[3]];
  }

  get pulling(): boolean {
    return this.pull[3] > 0;
  }

  endPull(): void {
    if (this.pull[3] === 0) return;
    this.pull = [0, 0, 0, 0];
    this.device.queue.writeBuffer(this.pinTargetsBuf, 0, this.pinTargetsCPU as Float32Array<ArrayBuffer>);
  }

  getArrangePositions(): Float32Array {
    return this.arrangePositionsCPU;
  }

  /** Leaves these pieces, by number, out of the picture and out of reach of the pointer. They are simulated as before. */
  hidePanels(hidden: ReadonlySet<number>): void {
    this.hidden = hidden;
    const { indexBuffer, flatCorners, cords, edgeStrips, seamLines, closureLines, buttons } = this.drawn;
    /** The groups of three numbers (or `size`) whose first `corners` are corners of pieces that are drawn; also puts them in `buffer`. */
    const shown = (values: Uint32Array, corners: number, buffer: GPUBuffer | null, size = 3): Uint32Array<ArrayBuffer> => {
      const kept = values.filter((_, i) => {
        const first = i - (i % size);
        for (let k = 0; k < corners; k++) if (hidden.has(this.panelIds[values[first + k]!]!)) return false;
        return true;
      }) as Uint32Array<ArrayBuffer>;
      if (buffer && kept.length > 0) this.device.queue.writeBuffer(buffer, 0, kept);
      return kept;
    };
    this.triangles = shown(indexBuffer, 3, this.indexBuf);
    this.flatCorners = shown(indexBuffer.subarray(0, flatCorners), 3, null).length;
    this.numCords = shown(cords, 2, this.cordBuf, CORD_VALUES).length / CORD_VALUES;
    this.numEdgeStrips = shown(edgeStrips, 2, this.edgeStripBuf).length / 3;
    this.numSeamLines = shown(seamLines, 2, this.seamLineBuf).length / 3;
    this.numClosureLines = shown(closureLines, 2, this.closureLineBuf).length / 3;
    this.numButtons = shown(buttons, 1, this.buttonBuf).length / 3;
  }

  /** Put a panel where `move` takes it from its `base` positions (while arranging, before any simulation step). */
  movePanel(panelIndex: number, base: Float32Array, move: PieceMove): void {
    const pos = this.arrangePositionsCPU;
    const pins = this.pinTargetsCPU;
    for (let i = 0; i < this.numVerts; i++) {
      if (this.panelIds[i] !== panelIndex) continue;
      const moved = movePoint(move, [base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!]);
      pos.set(moved, i * 4);
      pins.set(moved, i * 4);
    }
    for (const buf of [this.posBuf, this.candidateBuf, this.inertialBuf]) {
      this.device.queue.writeBuffer(buf, 0, pos.buffer, pos.byteOffset, pos.byteLength);
    }
    this.device.queue.writeBuffer(this.pinTargetsBuf, 0, pins.buffer, pins.byteOffset, pins.byteLength);
  }

  updateLimbCapsules(limbCapsules: Float32Array): void {
    this.device.queue.writeBuffer(this.limbCapsulesBuf, 0, limbCapsules.buffer, limbCapsules.byteOffset, limbCapsules.byteLength);
  }

  updateSimParams({
    dt = 1 / 120,
    gravity = 9.81,
    dampingRate = 0.4,
    bodyRadius = 0.005,
    bodyStiffness = 1200.0,
    stitchStiffness = 18.0,
    friction = 0.55,
    pressure = 0,
    /** Sideways push on all cloth (m/s²), see wiggle.ts. */
    wiggle = [0, 0, 0] as Triple,
    /** Wind (m/s), see wind.ts. */
    wind = [0, 0, 0] as Triple,
    frictionEps = 0.01,
    enableDressForm = true,
    enableFloor = true,
    animatedLimbs = false,
    floorY = -0.96,
    poseVel = [0, 0, 0, 0] as [number, number, number, number],
    invPelvis = null as Float32Array | null,
  } = {}): void {
    const buf = new ArrayBuffer(224);
    const u32 = new Uint32Array(buf);
    const f32 = new Float32Array(buf);

    u32[0] = this.numVerts;
    u32[1] = this.numFaces;
    u32[2] = this.numHinges;
    u32[3] = this.numStitches;

    f32[4] = dt;
    f32[5] = gravity;
    f32[6] = dampingRate > 0 ? Math.exp(-dampingRate * dt) : 1.0;
    f32[7] = frictionEps * dt;

    f32[8] = bodyRadius;
    f32[9] = bodyStiffness;
    f32[10] = stitchStiffness;
    f32[11] = friction;

    u32[12] = (enableDressForm ? 1 : 0) | (enableFloor ? 2 : 0) | (animatedLimbs ? 4 : 0);
    f32[13] = floorY;
    f32[14] = 0.0001;
    f32[15] = pressure;

    f32.set(this.pull, 16);
    f32.set(wiggle, 20);
    f32[23] = PULL_GRIP;

    f32[24] = this.sdfMin[0];
    f32[25] = this.sdfMin[1];
    f32[26] = this.sdfMin[2];
    f32[27] = 0.0;

    f32[28] = this.sdfMax[0];
    f32[29] = this.sdfMax[1];
    f32[30] = this.sdfMax[2];
    f32[31] = 0.0;

    f32[32] = poseVel[0];
    f32[33] = poseVel[1];
    f32[34] = poseVel[2];
    f32[35] = poseVel[3];

    if (invPelvis && invPelvis.length === 16) {
      f32.set(invPelvis, 36);
    } else {
      // Identity mat4x4
      f32[36] = 1; f32[41] = 1; f32[46] = 1; f32[51] = 1;
    }

    f32.set(wind, 52);

    this.device.queue.writeBuffer(this.simParamsBuf, 0, buf);
  }

  encodeNormals(encoder: GPUCommandEncoder): void {
    const wgVerts = Math.ceil(this.numVerts / 64);
    const wgFaces = Math.ceil(this.numFaces / 64);
    const pass = encoder.beginComputePass({ label: 'smooth_normals' });
    pass.setPipeline(this.pFaceNormals);
    pass.setBindGroup(0, this.bgFaceNorm0);
    pass.setBindGroup(1, this.bgFaceNorm1);
    pass.dispatchWorkgroups(wgFaces);

    pass.setPipeline(this.pSmoothNormals);
    pass.setBindGroup(0, this.bgSmoothNorm0);
    pass.setBindGroup(1, this.bgSmoothNorm1);
    pass.setBindGroup(2, this.bgSmoothNorm2);
    pass.dispatchWorkgroups(wgVerts);
    pass.end();
  }

  encodeSubstep(encoder: GPUCommandEncoder, iterations = 14): void {
    const wgVerts = Math.ceil(this.numVerts / 64);
    const wgFaces = Math.ceil(this.numFaces / 64);
    const wgHinges = Math.ceil(this.numHinges / 64);
    const wgStitches = Math.ceil(this.numStitches / 64);
    const wgBlocks = Math.ceil(this.numVerts / 8);

    const pass = encoder.beginComputePass({ label: 'nedo_garment_substep' });

    pass.setPipeline(this.pPrepare);
    pass.setBindGroup(0, this.bgPrepare);
    pass.dispatchWorkgroups(wgVerts);

    for (let it = 0; it < iterations; it++) {
      pass.setPipeline(this.pVertGrad);
      pass.setBindGroup(0, this.bgVertGrad);
      pass.setBindGroup(1, this.bgVertGrad1);
      pass.dispatchWorkgroups(wgVerts);

      pass.setPipeline(this.pStretchGrad);
      pass.setBindGroup(0, this.bgStretch0);
      pass.setBindGroup(1, this.bgStretch1);
      pass.dispatchWorkgroups(wgFaces);

      if (this.numHinges > 0) {
        pass.setPipeline(this.pBendGrad);
        pass.setBindGroup(0, this.bgBend0);
        pass.setBindGroup(1, this.bgBend1);
        pass.setBindGroup(2, this.bgBend2);
        pass.dispatchWorkgroups(wgHinges);
      }

      if (this.numStitches > 0) {
        pass.setPipeline(this.pStitchGrad);
        pass.setBindGroup(0, this.bgStitch0);
        pass.setBindGroup(1, this.bgStitch1);
        pass.setBindGroup(2, this.bgStitch2);
        pass.dispatchWorkgroups(wgStitches);
      }

      pass.setPipeline(this.pGatherGrad);
      pass.setBindGroup(0, this.bgGather0);
      pass.setBindGroup(1, this.bgGather1);
      pass.setBindGroup(2, this.bgGather2);
      pass.dispatchWorkgroups(wgVerts);

      pass.setPipeline(this.pReduce1);
      pass.setBindGroup(0, this.bgRed0);
      pass.setBindGroup(1, this.bgRed1);
      pass.dispatchWorkgroups(this.numParts);

      pass.setPipeline(this.pReduce2);
      pass.setBindGroup(0, this.bgRed2_0);
      pass.setBindGroup(1, this.bgRed2_1);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.pEncode);
      pass.setBindGroup(0, this.bgEnc0);
      pass.setBindGroup(1, this.bgEnc1);
      pass.dispatchWorkgroups(wgBlocks);

      pass.setPipeline(this.pUpdate);
      pass.setBindGroup(0, this.bgUpd0);
      pass.setBindGroup(1, this.bgUpd1);
      pass.dispatchWorkgroups(wgBlocks);

      pass.setPipeline(this.pScale);
      pass.setBindGroup(0, this.bgScale0);
      pass.setBindGroup(1, this.bgScale1);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.pApply);
      pass.setBindGroup(0, this.bgApply0);
      pass.setBindGroup(1, this.bgApply1);
      pass.dispatchWorkgroups(wgVerts);
    }

    this._encodeCollision(pass);

    pass.setPipeline(this.pFinish);
    pass.setBindGroup(0, this.bgFinish);
    pass.setBindGroup(1, this.bgFinish1);
    pass.dispatchWorkgroups(wgVerts);
    pass.end();
  }

  destroy(): void {
    this.sdfTex?.destroy();
    this.sdfTex = null;
    for (const b of this.allBuffers) b.destroy();
    this.allBuffers = [];
  }
}
