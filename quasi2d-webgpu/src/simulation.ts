import { FFT2D } from './fft';
import { MAX_PARTICLES } from './particle-scale';
import { simulationShader } from './simulation-shaders';

export type HydroMode = 'q2d' | 't2d' | 'free';
export type Preset = 'mixing' | 'density' | 'uniform';

export interface SimulationOptions {
  mode: HydroMode;
  preset: Preset;
  particleCount: number;
  temperature: number;
  seed?: number;
}

export interface SimulationMetrics {
  time: number;
  msd: number;
  normalizedMSD: number;
}

const GRID_SIZE = 128;
const BOX_SIZE = 96;
const HYDRODYNAMIC_RADIUS = 1;
const SUPPORT = 4;
const TRAIL_LENGTH = 128;
const FIXED_SCALE = 1_000_000;
const WORKGROUP_SIZE = 64;

const modeId: Record<HydroMode, number> = { q2d: 0, t2d: 1, free: 2 };

function mulberry32(seed: number) {
  return () => {
    let value = seed += 0x6D2B79F5;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function gaussianFrom(random: () => number) {
  const u = Math.max(random(), 1e-7);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function dispatchCount(count: number) {
  return Math.ceil(count / WORKGROUP_SIZE);
}

export class Quasi2DSimulation {
  readonly particleBuffer: GPUBuffer;
  readonly fieldABuffer: GPUBuffer;
  readonly fieldBBuffer: GPUBuffer;
  readonly trailBuffer: GPUBuffer;
  readonly gridSize = GRID_SIZE;
  readonly boxSize = BOX_SIZE;
  readonly maxParticles = MAX_PARTICLES;

  mode: HydroMode;
  preset: Preset;
  particleCount: number;
  temperature: number;
  seed: number;
  step = 0;
  time = 0;
  trailHead = 0;
  trailCount = 0;
  spectralDiagnostics = false;

  private readonly device: GPUDevice;
  private readonly fft: FFT2D;
  private readonly paramsBuffer: GPUBuffer;
  private readonly accumBuffer: GPUBuffer;
  private readonly spectrumBuffer: GPUBuffer;
  private readonly derivativeBuffer: GPUBuffer;
  private readonly readbackBuffer: GPUBuffer;
  private readonly bindGroup: GPUBindGroup;
  private readonly pipelines: Record<string, GPUComputePipeline>;
  private readonly initialPositions: Float32Array;
  private pointer = { x: 0, y: 0, fx: 0, fy: 0, active: false, radius: 5 };
  private mapping = false;

  constructor(device: GPUDevice, options: SimulationOptions) {
    this.device = device;
    this.mode = options.mode;
    this.preset = options.preset;
    this.particleCount = options.particleCount;
    this.temperature = options.temperature;
    this.seed = options.seed ?? 1802;
    this.initialPositions = new Float32Array(MAX_PARTICLES * 4);

    const cellCount = GRID_SIZE * GRID_SIZE;
    this.paramsBuffer = device.createBuffer({
      label: 'BD-2D parameters',
      size: 96,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.particleBuffer = device.createBuffer({
      label: 'Particle positions and species',
      size: MAX_PARTICLES * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.accumBuffer = device.createBuffer({
      label: 'Fixed-point spread accumulation',
      size: cellCount * 4 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.spectrumBuffer = device.createBuffer({
      label: 'Two-component complex Fourier field',
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.derivativeBuffer = device.createBuffer({
      label: 'Spectral divergence and vorticity',
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.fieldABuffer = device.createBuffer({
      label: 'Density color and velocity field',
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.fieldBBuffer = device.createBuffer({
      label: 'Divergence vorticity and speed field',
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.trailBuffer = device.createBuffer({
      label: 'Tracer history',
      size: TRAIL_LENGTH * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.readbackBuffer = device.createBuffer({
      label: 'Particle metrics readback',
      size: MAX_PARTICLES * 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });

    const bindGroupLayout = device.createBindGroupLayout({
      label: 'BD-2D compute bindings',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuffer } },
        { binding: 1, resource: { buffer: this.particleBuffer } },
        { binding: 2, resource: { buffer: this.accumBuffer } },
        { binding: 3, resource: { buffer: this.spectrumBuffer } },
        { binding: 4, resource: { buffer: this.fieldABuffer } },
        { binding: 5, resource: { buffer: this.fieldBBuffer } },
        { binding: 6, resource: { buffer: this.trailBuffer } },
        { binding: 7, resource: { buffer: this.derivativeBuffer } },
      ],
    });

    const module = device.createShaderModule({
      label: 'BD-2D compute kernels',
      code: simulationShader,
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });
    const entryPoints = [
      'clearAccum', 'clearSpectrum', 'spreadParticles', 'prepareSpectrum',
      'solveSpectral', 'spectralDerivatives', 'interpolateAndAdvance', 'advanceFree', 'buildField', 'recordTrail',
    ];
    this.pipelines = Object.fromEntries(entryPoints.map((entryPoint) => [entryPoint,
      device.createComputePipeline({ layout, compute: { module, entryPoint } }),
    ]));
    this.fft = new FFT2D(device, GRID_SIZE);
    this.reset();
  }

  get packingFraction() {
    return this.particleCount * Math.PI * HYDRODYNAMIC_RADIUS ** 2 / (BOX_SIZE * BOX_SIZE);
  }

  get concentration() {
    return this.particleCount / (BOX_SIZE * BOX_SIZE);
  }

  get chi0() {
    let beta = 1 / (6 * Math.PI * HYDRODYNAMIC_RADIUS);
    if (this.mode === 'q2d') {
      beta /= 1 + 4.41 * HYDRODYNAMIC_RADIUS / BOX_SIZE;
    } else if (this.mode === 't2d') {
      beta = Math.log(BOX_SIZE / (3.71 * HYDRODYNAMIC_RADIUS)) / (4 * Math.PI);
    }
    return beta * this.temperature;
  }

  get baseDt() {
    const densityFactor = Math.min(1, 0.8 / Math.max(0.8, this.packingFraction));
    if (this.mode === 't2d') return 0.1 * densityFactor;
    if (this.mode === 'free') return 0.5;
    return 0.5 * densityFactor;
  }

  reset(options: Partial<SimulationOptions> = {}) {
    this.mode = options.mode ?? this.mode;
    this.preset = options.preset ?? this.preset;
    this.particleCount = Math.min(MAX_PARTICLES, options.particleCount ?? this.particleCount);
    this.temperature = options.temperature ?? this.temperature;
    this.seed = options.seed ?? this.seed;
    this.step = 0;
    this.time = 0;
    this.trailHead = 0;
    this.trailCount = 0;
    this.pointer.active = false;

    const random = mulberry32(this.seed);
    const positions = new Float32Array(this.particleCount * 4);
    for (let index = 0; index < this.particleCount; index++) {
      const offset = index * 4;
      let x = random() * BOX_SIZE;
      let y = random() * BOX_SIZE;
      if (this.preset === 'density' && random() < 0.38) {
        y = BOX_SIZE * 0.5 + gaussianFrom(random) * BOX_SIZE / 14;
        y = (y + BOX_SIZE) % BOX_SIZE;
      }
      let species = random() < 0.5 ? 0 : 1;
      if (this.preset === 'mixing') species = x < BOX_SIZE * 0.5 ? 0 : 1;
      positions[offset] = x;
      positions[offset + 1] = y;
      positions[offset + 2] = species;
      positions[offset + 3] = random();
    }
    this.initialPositions.set(positions);
    this.device.queue.writeBuffer(this.particleBuffer, 0, positions);
    this.device.queue.writeBuffer(this.trailBuffer, 0, new Float32Array(TRAIL_LENGTH * 4));
    this.device.queue.writeBuffer(this.accumBuffer, 0, new Uint32Array(GRID_SIZE * GRID_SIZE * 4));
    this.device.queue.writeBuffer(this.spectrumBuffer, 0, new Float32Array(GRID_SIZE * GRID_SIZE * 4));
    this.device.queue.writeBuffer(this.derivativeBuffer, 0, new Float32Array(GRID_SIZE * GRID_SIZE * 4));
    this.device.queue.writeBuffer(this.fieldABuffer, 0, new Float32Array(GRID_SIZE * GRID_SIZE * 4));
    this.device.queue.writeBuffer(this.fieldBBuffer, 0, new Float32Array(GRID_SIZE * GRID_SIZE * 4));
  }

  setPointer(x: number, y: number, fx: number, fy: number, active = true) {
    this.pointer = { x, y, fx, fy, active, radius: 5 };
  }

  releasePointer() {
    this.pointer.active = false;
    this.pointer.fx = 0;
    this.pointer.fy = 0;
  }

  private writeParams(dt: number) {
    const data = new ArrayBuffer(96);
    const floats = new Float32Array(data);
    const uints = new Uint32Array(data);
    const cells = GRID_SIZE * GRID_SIZE;
    const sigma2 = this.mode === 't2d'
      ? (0.6655697663723789 * HYDRODYNAMIC_RADIUS) ** 2
      : HYDRODYNAMIC_RADIUS ** 2 / Math.PI;
    const noiseAmplitude = cells * Math.sqrt(
      2 * this.temperature / (dt * BOX_SIZE * BOX_SIZE),
    );
    uints.set([GRID_SIZE, this.particleCount, this.step, this.seed >>> 0], 0);
    floats.set([dt, this.time, this.temperature, BOX_SIZE], 4);
    floats.set([HYDRODYNAMIC_RADIUS, sigma2, 1, this.chi0], 8);
    uints.set([
      modeId[this.mode], SUPPORT, this.pointer.active ? 1 : 0, this.spectralDiagnostics ? 1 : 0,
    ], 12);
    floats.set([this.pointer.x, this.pointer.y, this.pointer.fx, this.pointer.fy], 16);
    floats.set([this.pointer.radius, FIXED_SCALE, 1 / this.concentration, noiseAmplitude], 20);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, data);
  }

  private pass(encoder: GPUCommandEncoder, name: string, count: number) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipelines[name]);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(dispatchCount(count));
    pass.end();
  }

  encodeStep(encoder: GPUCommandEncoder) {
    const dt = this.baseDt;
    const cells = GRID_SIZE * GRID_SIZE;
    this.writeParams(dt);
    this.pass(encoder, 'clearAccum', cells * 4);
    this.pass(encoder, 'spreadParticles', this.particleCount);
    this.pass(encoder, 'prepareSpectrum', cells);
    if (this.mode === 'free') {
      this.pass(encoder, 'advanceFree', this.particleCount);
    } else {
      this.fft.transform(encoder, this.spectrumBuffer, false);
      this.pass(encoder, 'solveSpectral', cells);
      if (this.spectralDiagnostics) {
        this.pass(encoder, 'spectralDerivatives', cells);
        this.fft.transform(encoder, this.derivativeBuffer, true);
      }
      this.fft.transform(encoder, this.spectrumBuffer, true);
      this.pass(encoder, 'interpolateAndAdvance', this.particleCount);
    }
    this.pass(encoder, 'buildField', cells);
    this.pass(encoder, 'recordTrail', 1);

    if (this.step % 4 === 0) {
      this.trailHead = (this.step / 4) % TRAIL_LENGTH;
      this.trailCount = Math.min(this.trailCount + 1, TRAIL_LENGTH);
    }
    this.step++;
    this.time += dt;
  }

  encodeRefresh(encoder: GPUCommandEncoder) {
    const cells = GRID_SIZE * GRID_SIZE;
    this.writeParams(this.baseDt);
    this.pass(encoder, 'clearAccum', cells * 4);
    this.pass(encoder, 'spreadParticles', this.particleCount);
    this.pass(encoder, 'clearSpectrum', cells);
    this.pass(encoder, 'buildField', cells);
  }

  async readMetrics(): Promise<SimulationMetrics | null> {
    if (this.mapping || this.particleCount === 0) return null;
    this.mapping = true;
    try {
      const encoder = this.device.createCommandEncoder();
      encoder.copyBufferToBuffer(
        this.particleBuffer, 0, this.readbackBuffer, 0, this.particleCount * 16,
      );
      this.device.queue.submit([encoder.finish()]);
      const readBytes = this.particleCount * 16;
      await this.readbackBuffer.mapAsync(GPUMapMode.READ, 0, readBytes);
      const copy = new Float32Array(this.readbackBuffer.getMappedRange(0, readBytes).slice(0));
      this.readbackBuffer.unmap();
      const stride = Math.max(1, Math.ceil(this.particleCount / 16_384));
      let samples = 0;
      let msd = 0;
      for (let index = 0; index < this.particleCount; index += stride) {
        const offset = index * 4;
        let dx = Math.abs(copy[offset] - this.initialPositions[offset]);
        let dy = Math.abs(copy[offset + 1] - this.initialPositions[offset + 1]);
        dx = Math.min(dx, BOX_SIZE - dx);
        dy = Math.min(dy, BOX_SIZE - dy);
        msd += dx * dx + dy * dy;
        samples++;
      }
      msd /= samples;
      const normalizedMSD = this.time > 0 && this.chi0 > 0
        ? msd / (4 * this.chi0 * this.time)
        : 1;
      return { time: this.time, msd, normalizedMSD };
    } catch (error) {
      console.warn('Unable to read particle metrics', error);
      return null;
    } finally {
      this.mapping = false;
    }
  }

  destroy() {
    this.fft.destroy();
    this.paramsBuffer.destroy();
    this.particleBuffer.destroy();
    this.accumBuffer.destroy();
    this.spectrumBuffer.destroy();
    this.derivativeBuffer.destroy();
    this.fieldABuffer.destroy();
    this.fieldBBuffer.destroy();
    this.trailBuffer.destroy();
    this.readbackBuffer.destroy();
  }
}
