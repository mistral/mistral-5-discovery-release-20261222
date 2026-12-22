import { simulationShader } from '../src/simulation-shaders';

export const BOX_SIZE = 96;
export const FIXED_SCALE = 1_000_000;

const bufferNames = [
  'params', 'particles', 'accum', 'spectrum',
  'fieldA', 'fieldB', 'trail', 'derivatives',
] as const;

type BufferName = typeof bufferNames[number];
type PipelineName = 'clearAccum' | 'spreadParticles' | 'solveSpectral' | 'interpolateAndAdvance' | 'advanceFree';

export function createStorage(device: GPUDevice, byteLength: number, label: string) {
  return device.createBuffer({
    label,
    size: byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
}

export async function readBuffer(device: GPUDevice, buffer: GPUBuffer, byteLength: number) {
  const readback = device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, readback, 0, byteLength);
  device.queue.submit([encoder.finish()]);
  await readback.mapAsync(GPUMapMode.READ);
  const result = readback.getMappedRange().slice(0);
  readback.unmap();
  readback.destroy();
  return result;
}

export class PhysicsHarness {
  readonly buffers: Record<BufferName, GPUBuffer>;
  private readonly bindGroup: GPUBindGroup;
  private readonly pipelines: Record<PipelineName, GPUComputePipeline>;
  step = 0;
  seed = 1802;

  constructor(
    readonly device: GPUDevice,
    readonly gridSize: number,
    readonly particleCount: number,
    public mode = 0,
    public temperature = 0,
    public dt = 0.5,
  ) {
    const cells = gridSize * gridSize;
    const particleBytes = Math.max(16, particleCount * 16);
    this.buffers = {
      params: device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      particles: createStorage(device, particleBytes, 'test particles'),
      accum: createStorage(device, cells * 16, 'test accumulation'),
      spectrum: createStorage(device, cells * 16, 'test spectrum'),
      fieldA: createStorage(device, cells * 16, 'test field A'),
      fieldB: createStorage(device, cells * 16, 'test field B'),
      trail: createStorage(device, 128 * 16, 'test trail'),
      derivatives: createStorage(device, cells * 16, 'test derivatives'),
    };

    const bindGroupLayout = device.createBindGroupLayout({
      entries: bufferNames.map((name, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: name === 'params' ? 'uniform' as const : 'storage' as const },
      })),
    });
    this.bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: bufferNames.map((name, binding) => ({
        binding,
        resource: { buffer: this.buffers[name] },
      })),
    });
    const module = device.createShaderModule({ code: simulationShader });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });
    const names: PipelineName[] = [
      'clearAccum', 'spreadParticles', 'solveSpectral', 'interpolateAndAdvance', 'advanceFree',
    ];
    this.pipelines = Object.fromEntries(names.map((name) => [name,
      device.createComputePipeline({ layout, compute: { module, entryPoint: name } }),
    ])) as Record<PipelineName, GPUComputePipeline>;
    this.writeParams();
  }

  writeParams() {
    const data = new ArrayBuffer(96);
    const floats = new Float32Array(data);
    const uints = new Uint32Array(data);
    const cells = this.gridSize * this.gridSize;
    const sigma2 = this.mode === 1 ? 0.6655697663723789 ** 2 : 1 / Math.PI;
    const concentration = Math.max(1, this.particleCount) / (BOX_SIZE * BOX_SIZE);
    const noiseAmplitude = cells * Math.sqrt(
      2 * this.temperature / (this.dt * BOX_SIZE * BOX_SIZE),
    );
    uints.set([this.gridSize, this.particleCount, this.step, this.seed >>> 0], 0);
    floats.set([this.dt, this.step * this.dt, this.temperature, BOX_SIZE], 4);
    floats.set([1, sigma2, 1, this.temperature / (6 * Math.PI)], 8);
    uints.set([this.mode, 4, 0, 0], 12);
    floats.set([0, 0, 0, 0], 16);
    floats.set([5, FIXED_SCALE, 1 / concentration, noiseAmplitude], 20);
    this.device.queue.writeBuffer(this.buffers.params, 0, data);
  }

  write(name: BufferName, data: BufferSource) {
    this.device.queue.writeBuffer(this.buffers[name], 0, data);
  }

  read(name: BufferName, byteLength: number) {
    return readBuffer(this.device, this.buffers[name], byteLength);
  }

  pass(encoder: GPUCommandEncoder, name: PipelineName, count: number) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipelines[name]);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
  }

  encodeSpread(encoder: GPUCommandEncoder) {
    const cells = this.gridSize * this.gridSize;
    this.pass(encoder, 'clearAccum', cells * 4);
    this.pass(encoder, 'spreadParticles', this.particleCount);
  }

  encodeSolve(encoder: GPUCommandEncoder) {
    this.pass(encoder, 'solveSpectral', this.gridSize * this.gridSize);
  }

  encodeInterpolate(encoder: GPUCommandEncoder) {
    this.pass(encoder, 'interpolateAndAdvance', this.particleCount);
  }

  encodeFree(encoder: GPUCommandEncoder) {
    this.pass(encoder, 'advanceFree', this.particleCount);
  }

  destroy() {
    Object.values(this.buffers).forEach((buffer) => buffer.destroy());
  }
}

export function directFFT(input: Float32Array, size: number, inverse: boolean) {
  const output = new Float32Array(input.length);
  const sign = inverse ? 1 : -1;
  const scale = inverse ? 1 / (size * size) : 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0;
      let ai = 0;
      let br = 0;
      let bi = 0;
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const angle = sign * 2 * Math.PI * (x * i + y * j) / size;
          const cosine = Math.cos(angle);
          const sine = Math.sin(angle);
          const offset = (j * size + i) * 4;
          ar += input[offset] * cosine - input[offset + 1] * sine;
          ai += input[offset] * sine + input[offset + 1] * cosine;
          br += input[offset + 2] * cosine - input[offset + 3] * sine;
          bi += input[offset + 2] * sine + input[offset + 3] * cosine;
        }
      }
      const target = (y * size + x) * 4;
      output[target] = ar * scale;
      output[target + 1] = ai * scale;
      output[target + 2] = br * scale;
      output[target + 3] = bi * scale;
    }
  }
  return output;
}

function erfcx(x: number) {
  const t = 1 / (1 + 0.5 * x);
  const polynomial = 1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))));
  return t * Math.exp(-1.26551223 + t * polynomial);
}

function kernelCoefficients(k2: number, mode: number) {
  if (mode === 1) return [0, 1 / (k2 * k2)];
  const k = Math.sqrt(k2);
  const kp = k / Math.sqrt(Math.PI);
  const inverseK3 = 1 / (k2 * k);
  const exponentialErfc = erfcx(kp);
  return [
    Math.max(0, 0.5 * inverseK3 * (exponentialErfc * (0.5 + kp * kp) - kp / Math.sqrt(Math.PI))),
    Math.max(0, 0.5 * inverseK3 * exponentialErfc),
  ];
}

function project(kx: number, ky: number, vx: number, vy: number, fk: number, gk: number) {
  const perpendicularDot = vx * ky - vy * kx;
  const longitudinalDot = vx * kx + vy * ky;
  return [
    ky * gk * perpendicularDot + kx * fk * longitudinalDot,
    -kx * gk * perpendicularDot + ky * fk * longitudinalDot,
  ];
}

export function referenceSolve(input: Float32Array, size: number, mode: number) {
  const output = new Float32Array(input.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      if (index === 0) continue;
      const signedX = x <= size / 2 ? x : x - size;
      const signedY = y <= size / 2 ? y : y - size;
      const kx = 2 * Math.PI * signedX / BOX_SIZE;
      const ky = 2 * Math.PI * signedY / BOX_SIZE;
      const [fk, gk] = kernelCoefficients(kx * kx + ky * ky, mode);
      const offset = index * 4;
      const real = project(kx, ky, input[offset], input[offset + 2], fk, gk);
      const imaginary = project(kx, ky, input[offset + 1], input[offset + 3], fk, gk);
      output[offset] = real[0];
      output[offset + 1] = imaginary[0];
      output[offset + 2] = real[1];
      output[offset + 3] = imaginary[1];
    }
  }
  return output;
}
