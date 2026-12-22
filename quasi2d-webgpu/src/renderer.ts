import type { Quasi2DSimulation } from './simulation';

export type FieldMode = 'species' | 'density' | 'velocity' | 'divergence';

const fieldId: Record<FieldMode, number> = { species: 0, density: 1, velocity: 2, divergence: 3 };

const renderShader = /* wgsl */ `
struct RenderParams {
  resolution: vec2<f32>,
  gridSize: u32,
  fieldMode: u32,
  options: vec4<u32>,
  physics: vec4<f32>,
  pointer: vec4<f32>,
};

@group(0) @binding(0) var<uniform> params: RenderParams;
@group(0) @binding(1) var<storage, read> particles: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> fieldA: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> fieldB: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> trail: array<vec4<f32>>;

const PI: f32 = 3.14159265358979323846;
const MINT = vec3<f32>(0.25, 0.94, 0.80);
const CORAL = vec3<f32>(1.0, 0.43, 0.32);
const INK = vec3<f32>(0.018, 0.055, 0.049);

fn wrap(value: i32, size: i32) -> u32 {
  var result = value % size;
  if (result < 0) { result += size; }
  return u32(result);
}

fn sampleA(uv: vec2<f32>) -> vec4<f32> {
  let n = i32(params.gridSize);
  let point = uv * f32(n) - vec2<f32>(0.5);
  let base = vec2<i32>(floor(point));
  let fraction = fract(point);
  let i00 = wrap(base.y, n) * u32(n) + wrap(base.x, n);
  let i10 = wrap(base.y, n) * u32(n) + wrap(base.x + 1, n);
  let i01 = wrap(base.y + 1, n) * u32(n) + wrap(base.x, n);
  let i11 = wrap(base.y + 1, n) * u32(n) + wrap(base.x + 1, n);
  return mix(mix(fieldA[i00], fieldA[i10], fraction.x),
    mix(fieldA[i01], fieldA[i11], fraction.x), fraction.y);
}

fn sampleB(uv: vec2<f32>) -> vec4<f32> {
  let n = i32(params.gridSize);
  let point = uv * f32(n) - vec2<f32>(0.5);
  let base = vec2<i32>(floor(point));
  let fraction = fract(point);
  let i00 = wrap(base.y, n) * u32(n) + wrap(base.x, n);
  let i10 = wrap(base.y, n) * u32(n) + wrap(base.x + 1, n);
  let i01 = wrap(base.y + 1, n) * u32(n) + wrap(base.x, n);
  let i11 = wrap(base.y + 1, n) * u32(n) + wrap(base.x + 1, n);
  return mix(mix(fieldB[i00], fieldB[i10], fraction.x),
    mix(fieldB[i01], fieldB[i11], fraction.x), fraction.y);
}

fn heatMap(value: f32) -> vec3<f32> {
  let x = clamp(value, 0.0, 1.0);
  let dark = vec3<f32>(0.015, 0.045, 0.065);
  let blue = vec3<f32>(0.08, 0.20, 0.38);
  let teal = vec3<f32>(0.10, 0.72, 0.65);
  let pale = vec3<f32>(0.92, 0.98, 0.78);
  return mix(mix(mix(dark, blue, smoothstep(0.0, 0.35, x)),
    teal, smoothstep(0.25, 0.72, x)), pale, smoothstep(0.70, 1.0, x));
}

fn addFlowArrows(color: vec3<f32>, fragment: vec4<f32>) -> vec3<f32> {
  if (params.options.x == 0u) { return color; }
  let spacing = 46.0 * params.resolution.x / 760.0;
  let cell = floor(fragment.xy / spacing);
  let center = (cell + vec2<f32>(0.5)) * spacing;
  let centerUv = vec2<f32>(center.x / params.resolution.x, 1.0 - center.y / params.resolution.y);
  let velocity = sampleA(centerUv).zw;
  let speed = length(velocity);
  if (speed < 0.00001) { return color; }
  let direction = vec2<f32>(velocity.x, -velocity.y) / speed;
  let point = (fragment.xy - center) / spacing;
  let local = vec2<f32>(dot(point, direction), dot(point, vec2<f32>(-direction.y, direction.x)));
  let shaft = (1.0 - smoothstep(0.018, 0.038, abs(local.y)))
    * smoothstep(-0.30, -0.26, local.x) * (1.0 - smoothstep(0.14, 0.18, local.x));
  let headWidth = max(0.0, (0.31 - local.x) * 0.58);
  let head = (1.0 - smoothstep(headWidth, headWidth + 0.025, abs(local.y)))
    * smoothstep(0.10, 0.14, local.x) * (1.0 - smoothstep(0.29, 0.33, local.x));
  let alpha = clamp(shaft + head, 0.0, 1.0) * clamp(0.08 + speed * 0.22, 0.0, 0.42);
  return mix(color, vec3<f32>(0.67, 0.94, 0.87), alpha);
}

@vertex
fn backgroundVertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0),
  );
  return vec4<f32>(positions[index], 0.0, 1.0);
}

@fragment
fn backgroundFragment(@builtin(position) fragment: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = vec2<f32>(fragment.x / params.resolution.x, 1.0 - fragment.y / params.resolution.y);
  let a = sampleA(uv);
  let b = sampleB(uv);
  var color = INK;

  if (params.fieldMode == 0u) {
    let balance = clamp(0.5 + 0.5 * a.y / (abs(a.x) + 0.001), 0.0, 1.0);
    let species = mix(MINT, CORAL, balance);
    let colorEnergy = clamp(abs(a.y) * 0.62, 0.0, 1.0);
    let densityEnergy = clamp(abs(a.x - 1.0) * 0.32, 0.0, 1.0);
    color += species * (0.012 + 0.075 * colorEnergy) * clamp(a.x, 0.0, 2.0);
    color += MINT * densityEnergy * 0.045;
    let contour = abs(fract(a.x * 2.0) - 0.5);
    color += vec3<f32>(0.12, 0.24, 0.20) * (1.0 - smoothstep(0.015, 0.055, contour)) * 0.07;
  } else if (params.fieldMode == 1u) {
    color = heatMap(log(1.0 + max(a.x, 0.0) * 0.28) / log(2.5));
  } else if (params.fieldMode == 2u) {
    let energy = clamp(log(1.0 + b.z * 2.5) / log(12.0), 0.0, 1.0);
    color = heatMap(energy) * 0.82;
  } else {
    let divergence = tanh(b.x * params.physics.w);
    let negative = vec3<f32>(0.32, 0.20, 0.62);
    let positive = vec3<f32>(1.0, 0.48, 0.20);
    color = INK + mix(negative, positive, step(0.0, divergence)) * abs(divergence) * 0.85;
  }

  color = addFlowArrows(color, fragment);
  let gridUv = fract(uv * 16.0);
  let gridLine = max(1.0 - smoothstep(0.0, 0.025, min(gridUv.x, 1.0 - gridUv.x)),
    1.0 - smoothstep(0.0, 0.025, min(gridUv.y, 1.0 - gridUv.y)));
  color += vec3<f32>(0.08, 0.16, 0.14) * gridLine * 0.12;
  let vignette = 1.0 - 0.32 * pow(length(uv - vec2<f32>(0.5)), 1.6);
  color *= vignette;

  if (params.pointer.z != 0.0) {
    let pointerPx = vec2<f32>(
      params.pointer.x / params.physics.x * params.resolution.x,
      (1.0 - params.pointer.y / params.physics.x) * params.resolution.y,
    );
    let distance = length(fragment.xy - pointerPx);
    let radius = params.pointer.w / params.physics.x * params.resolution.x;
    let ring = 1.0 - smoothstep(1.5, 3.5, abs(distance - radius));
    color += MINT * ring * 0.42;
  }
  return vec4<f32>(color, 1.0);
}

struct ParticleVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec3<f32>,
  @location(2) tag: f32,
  @location(3) variation: f32,
};

@vertex
fn particleVertex(
  @builtin(vertex_index) vertex: u32,
  @builtin(instance_index) instance: u32,
) -> ParticleVertex {
  var corners = array<vec2<f32>, 4>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, 1.0),
  );
  let count = params.options.z;
  let index = instance % count;
  let image = select(instance / count, 4u, count > 16384u);
  let particle = particles[index];
  let offset = vec2<f32>(f32(image % 3u) - 1.0, f32(image / 3u) - 1.0) * params.physics.x;
  let corner = corners[vertex];
  let tagged = select(0.0, 1.0, index == 0u);
  let countRatio = 2048.0 / f32(count);
  let densityScale = clamp(pow(countRatio, 0.25), 0.28, 1.0);
  let radius = ((0.30 + particle.w * 0.12) * densityScale + tagged * 0.16) * 3.0;
  let world = particle.xy + offset + corner * radius;
  let clip = world / params.physics.x * 2.0 - vec2<f32>(1.0);
  var output: ParticleVertex;
  output.position = vec4<f32>(clip, 0.0, 1.0);
  output.uv = corner;
  output.color = mix(MINT, CORAL, particle.z);
  output.tag = tagged;
  output.variation = particle.w;
  return output;
}

@fragment
fn particleFragment(input: ParticleVertex) -> @location(0) vec4<f32> {
  let radius = length(input.uv);
  if (radius > 1.0) { discard; }
  let core = 1.0 - smoothstep(0.20, 0.35, radius);
  let glow = exp(-radius * radius * 3.5) * (1.0 - smoothstep(0.70, 1.0, radius));
  let ring = (1.0 - smoothstep(0.025, 0.065, abs(radius - 0.43))) * input.tag;
  var alpha = clamp(core * 0.88 + glow * 0.24 + ring * 0.65, 0.0, 1.0);
  let alphaScale = clamp(sqrt(2048.0 / f32(params.options.z)), 0.07, 1.0);
  alpha *= alphaScale;
  alpha += ring * 0.5 * (1.0 - alphaScale);
  if (params.fieldMode != 0u) { alpha *= 0.26; }
  var color = input.color * (0.82 + input.variation * 0.32);
  color = mix(color, vec3<f32>(0.94, 1.0, 0.96), core * 0.32 + ring * 0.75);
  return vec4<f32>(color * alpha, alpha);
}

struct TrailVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) age: f32,
};

@vertex
fn trailVertex(@builtin(vertex_index) index: u32) -> TrailVertex {
  let count = u32(params.physics.z);
  var output: TrailVertex;
  output.age = 0.0;
  output.position = vec4<f32>(2.0, 2.0, 2.0, 1.0);
  if (index >= count || count == 0u) { return output; }
  let head = i32(params.options.w);
  let chronological = (head - i32(count) + 1 + i32(index) + 128) % 128;
  let point = trail[u32(chronological)];
  if (point.z < 0.5) { return output; }
  let clip = point.xy / params.physics.x * 2.0 - vec2<f32>(1.0);
  output.position = vec4<f32>(clip, 0.0, 1.0);
  output.age = f32(index) / max(1.0, f32(count - 1u));
  return output;
}

@fragment
fn trailFragment(input: TrailVertex) -> @location(0) vec4<f32> {
  let alpha = (0.025 + 0.30 * input.age * input.age) * 0.65;
  let color = mix(vec3<f32>(0.16, 0.55, 0.50), vec3<f32>(0.85, 1.0, 0.93), input.age);
  return vec4<f32>(color * alpha, alpha);
}
`;

export class Quasi2DRenderer {
  private readonly device: GPUDevice;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: GPUCanvasContext;
  private readonly format: GPUTextureFormat;
  private readonly paramsBuffer: GPUBuffer;
  private readonly backgroundPipeline: GPURenderPipeline;
  private readonly particlePipeline: GPURenderPipeline;
  private readonly trailPipeline: GPURenderPipeline;

  constructor(device: GPUDevice, canvas: HTMLCanvasElement) {
    this.device = device;
    this.canvas = canvas;
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('Unable to create a WebGPU canvas context.');
    this.context = context;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format: this.format, alphaMode: 'premultiplied' });

    this.paramsBuffer = device.createBuffer({
      label: 'Render parameters', size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });
    const module = device.createShaderModule({ label: 'Field and particle rendering', code: renderShader });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });
    const primitive = { topology: 'triangle-list' as GPUPrimitiveTopology };
    const additive: GPUColorTargetState = {
      format: this.format,
      blend: {
        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      },
    };
    this.backgroundPipeline = device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: 'backgroundVertex' },
      fragment: { module, entryPoint: 'backgroundFragment', targets: [{ format: this.format }] },
      primitive,
    });
    this.particlePipeline = device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: 'particleVertex' },
      fragment: { module, entryPoint: 'particleFragment', targets: [additive] },
      primitive: { topology: 'triangle-strip' },
    });
    this.trailPipeline = device.createRenderPipeline({
      layout,
      vertex: { module, entryPoint: 'trailVertex' },
      fragment: {
        module,
        entryPoint: 'trailFragment',
        targets: [{
          format: this.format,
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'line-strip' },
    });
  }

  resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  encode(
    encoder: GPUCommandEncoder,
    simulation: Quasi2DSimulation,
    fieldMode: FieldMode,
    flow: boolean,
    trails: boolean,
    pointer: { x: number; y: number; radius: number } | null,
  ) {
    this.resize();
    const data = new ArrayBuffer(64);
    const floats = new Float32Array(data);
    const uints = new Uint32Array(data);
    floats.set([this.canvas.width, this.canvas.height], 0);
    uints.set([simulation.gridSize, fieldId[fieldMode]], 2);
    uints.set([flow ? 1 : 0, trails ? 1 : 0, simulation.particleCount, simulation.trailHead], 4);
    floats.set([simulation.boxSize, simulation.time, simulation.trailCount, 0.65], 8);
    floats.set([pointer?.x ?? 0, pointer?.y ?? 0, pointer ? 1 : 0, pointer?.radius ?? 5], 12);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, data);

    const bindGroup = this.device.createBindGroup({
      layout: this.backgroundPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuffer } },
        { binding: 1, resource: { buffer: simulation.particleBuffer } },
        { binding: 2, resource: { buffer: simulation.fieldABuffer } },
        { binding: 3, resource: { buffer: simulation.fieldBBuffer } },
        { binding: 4, resource: { buffer: simulation.trailBuffer } },
      ],
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0.018, g: 0.055, b: 0.049, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    pass.setBindGroup(0, bindGroup);
    pass.setPipeline(this.backgroundPipeline);
    pass.draw(3);
    if (trails && simulation.trailCount > 1) {
      pass.setPipeline(this.trailPipeline);
      pass.draw(simulation.trailCount);
    }
    pass.setPipeline(this.particlePipeline);
    const periodicImages = simulation.particleCount > 16384 ? 1 : 9;
    pass.draw(4, simulation.particleCount * periodicImages);
    pass.end();
  }

  destroy() {
    this.paramsBuffer.destroy();
  }
}
