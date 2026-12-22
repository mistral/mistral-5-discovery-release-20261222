/**
 * FFT2D — self-contained WebGPU 2D radix-2 Stockham FFT.
 *
 * Each grid element is one vec4<f32> holding TWO independent complex values:
 *   xy = complex A (x = re, y = im),  zw = complex B (z = re, w = im).
 * Both fields are transformed simultaneously, sharing the same twiddles.
 *
 * Layout: row-major size x size grid; element (x, y) lives at flat index
 * y * size + x, 16 bytes per element.
 *
 * Algorithm: log2(size) horizontal (row) Stockham passes followed by
 * log2(size) vertical (column) passes, ping-ponging between two internal
 * storage buffers. Every pass reads one buffer and writes the other, so no
 * pass ever reads and writes the same buffer. Forward is unnormalized; the
 * inverse applies the 1 / (size * size) factor exactly once, folded into the
 * final pass.
 *
 * All GPU objects (buffers, uniforms, bind groups, pipeline) are created in
 * the constructor and reused; transform() only records commands.
 *
 * Integration requirements on the caller's `data` buffer:
 *   - usage must include GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
 *   - size must be at least size * size * 16 bytes
 *   - contents: row-major vec4<f32> grid as described above
 */

const FFT_WGSL = /* wgsl */ `
struct Params {
  m: u32,      // butterfly span of this pass (2^stage)
  mh: u32,     // m / 2
  dir: u32,    // 0 = horizontal (along x), 1 = vertical (along y)
  n: u32,      // grid size
  sign: f32,   // -1 = forward, +1 = inverse (twiddle sign)
  scale: f32,  // output multiplier (1/(n*n) on the last pass of an inverse)
  halfN: u32,  // n / 2
  pad: u32
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> twiddles: array<vec2<f32>>;

// Multiply both complex values packed in v by the twiddle (wr + i*wi).
fn cmulTwiddle(v: vec4<f32>, wr: f32, wi: f32) -> vec4<f32> {
  return vec4<f32>(
    v.x * wr - v.y * wi,
    v.x * wi + v.y * wr,
    v.z * wr - v.w * wi,
    v.z * wi + v.w * wr
  );
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;      // butterfly index within the line, [0, n/2)
  let line = gid.y;   // row (horizontal) or column (vertical), [0, n)
  if (k >= P.halfN || line >= P.n) {
    return;
  }

  // Stockham butterfly indexing (numerically verified against a direct DFT):
  let j = k % P.mh;   // twiddle power within the group
  let i = k / P.mh;   // group index, [0, n/m)

  let pU = i * P.mh + j;  // source position of u within the line
  let pV = pU + P.halfN;  // source position of v (always n/2 away)
  let q0 = i * P.m + j;   // destination position of (u + w*v)
  let q1 = q0 + P.mh;     // destination position of (u - w*v)

  var idxU: u32 = 0u;
  var idxV: u32 = 0u;
  var idx0: u32 = 0u;
  var idx1: u32 = 0u;
  if (P.dir == 0u) {
    // Horizontal: line is the row y, positions are x. Flat index = y*n + x.
    idxU = line * P.n + pU;
    idxV = line * P.n + pV;
    idx0 = line * P.n + q0;
    idx1 = line * P.n + q1;
  } else {
    // Vertical: line is the column x, positions are y. Flat index = y*n + x.
    idxU = pU * P.n + line;
    idxV = pV * P.n + line;
    idx0 = q0 * P.n + line;
    idx1 = q1 * P.n + line;
  }

  let u = src[idxU];
  let v = src[idxV];

  let twiddle = twiddles[j];
  let t = cmulTwiddle(v, twiddle.x, twiddle.y);

  dst[idx0] = (u + t) * P.scale;
  dst[idx1] = (u - t) * P.scale;
}
`;

export class FFT2D {
  readonly size: number;

  private readonly device: GPUDevice;
  private readonly logSize: number;
  private readonly halfSize: number;
  private readonly byteSize: number;
  private readonly workgroupSize = 64;

  /** Ping-pong storage: pass p reads buffers[p % 2], writes buffers[(p + 1) % 2]. */
  private readonly buffers: GPUBuffer[] = [];
  /** One 32-byte uniform buffer per (pass, inverse) combination. */
  private readonly uniformBuffers: GPUBuffer[][] = [];
  /** Precomputed float32 twiddle factors for each pass and direction. */
  private readonly twiddleBuffers: GPUBuffer[][] = [];
  /** One bind group per (pass, inverse) combination, parity baked in. */
  private readonly bindGroups: GPUBindGroup[][] = [];
  private readonly pipeline: GPUComputePipeline;

  private destroyed = false;

  constructor(device: GPUDevice, size: number) {
    if (!Number.isInteger(size) || size < 1 || (size & (size - 1)) !== 0) {
      throw new Error(`FFT2D: size must be a positive power of two, got ${size}`);
    }
    this.device = device;
    this.size = size;
    this.logSize = Math.round(Math.log2(size));
    this.halfSize = size >> 1;
    this.byteSize = size * size * 16; // one vec4<f32> per grid element

    const module = device.createShaderModule({ code: FFT_WGSL });
    this.pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    });
    const bindGroupLayout = this.pipeline.getBindGroupLayout(0);

    const storageUsage =
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    for (let b = 0; b < 2; b++) {
      this.buffers.push(device.createBuffer({ size: this.byteSize, usage: storageUsage }));
    }

    // Pass p in [0, 2*logSize): first logSize passes are horizontal stages
    // 1..logSize, the rest are the same stages vertical. Everything that
    // varies per pass or per direction (m, mh, dir, twiddle sign, scale) is
    // baked into per-pass uniform buffers here, so transform() never needs
    // to write to the queue and is safe to record multiple times into the
    // same encoder before submission.
    const passCount = 2 * this.logSize;
    for (let p = 0; p < passCount; p++) {
      const stage = (p % this.logSize) + 1;
      const m = 1 << stage;
      const mh = m >> 1;
      const dir = p < this.logSize ? 0 : 1;
      const isLastPass = p === passCount - 1;

      this.uniformBuffers.push([]);
      this.twiddleBuffers.push([]);
      this.bindGroups.push([]);
      for (let inv = 0; inv < 2; inv++) {
        const inverse = inv === 1;
        const sign = inverse ? 1 : -1;
        // Inverse scaling 1/(n*n) applied exactly once, in the final pass.
        const scale = inverse && isLastPass ? 1 / (size * size) : 1;

        const ubuf = device.createBuffer({
          size: 32,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const ab = new ArrayBuffer(32);
        const u32 = new Uint32Array(ab);
        const f32 = new Float32Array(ab);
        u32[0] = m;
        u32[1] = mh;
        u32[2] = dir;
        u32[3] = size;
        f32[4] = sign;
        f32[5] = scale;
        u32[6] = this.halfSize;
        u32[7] = 0;
        device.queue.writeBuffer(ubuf, 0, ab);
        this.uniformBuffers[p].push(ubuf);

        const twiddleBuffer = device.createBuffer({
          size: mh * 8,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        const twiddleData = new Float32Array(mh * 2);
        for (let j = 0; j < mh; j++) {
          const angle = sign * 2 * Math.PI * j / m;
          twiddleData[j * 2] = Math.cos(angle);
          twiddleData[j * 2 + 1] = Math.sin(angle);
        }
        device.queue.writeBuffer(twiddleBuffer, 0, twiddleData);
        this.twiddleBuffers[p].push(twiddleBuffer);

        this.bindGroups[p].push(
          device.createBindGroup({
            layout: bindGroupLayout,
            entries: [
              { binding: 0, resource: { buffer: ubuf } },
              { binding: 1, resource: { buffer: this.buffers[p % 2] } },
              { binding: 2, resource: { buffer: this.buffers[(p + 1) % 2] } },
              { binding: 3, resource: { buffer: twiddleBuffer } },
            ],
          }),
        );
      }
    }
  }

  /**
   * Records a full 2D FFT of `data` into `encoder`.
   *
   * Copies `data` into internal storage, runs log2(size) horizontal plus
   * log2(size) vertical Stockham passes, then copies the result back into
   * `data`. Forward is unnormalized; inverse includes 1/(size*size) once.
   */
  transform(encoder: GPUCommandEncoder, data: GPUBuffer, inverse: boolean): void {
    if (this.destroyed) {
      throw new Error('FFT2D: transform() called after destroy()');
    }
    if (data.size < this.byteSize) {
      throw new Error(
        `FFT2D: data buffer is ${data.size} bytes, need at least ${this.byteSize}`,
      );
    }
    const inv = inverse ? 1 : 0;
    const passCount = 2 * this.logSize;

    // Stage the input into internal storage.
    encoder.copyBufferToBuffer(data, 0, this.buffers[0], 0, this.byteSize);

    for (let p = 0; p < passCount; p++) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroups[p][inv]);
      pass.dispatchWorkgroups(
        Math.ceil(this.halfSize / this.workgroupSize),
        this.size,
      );
      pass.end();
    }

    // passCount is always even, so the final result lives in buffers[0];
    // computed generically to keep the parity logic explicit.
    const resultIndex = passCount % 2;
    encoder.copyBufferToBuffer(this.buffers[resultIndex], 0, data, 0, this.byteSize);
  }

  /** Releases all internal GPU buffers. The instance must not be used after. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const b of this.buffers) b.destroy();
    for (const row of this.uniformBuffers) {
      for (const b of row) b.destroy();
    }
    for (const row of this.twiddleBuffers) {
      for (const b of row) b.destroy();
    }
    this.buffers.length = 0;
    this.uniformBuffers.length = 0;
    this.twiddleBuffers.length = 0;
    this.bindGroups.length = 0;
  }
}
