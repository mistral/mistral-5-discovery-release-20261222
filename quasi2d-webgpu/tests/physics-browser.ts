import { FFT2D } from '../src/fft';
import {
  BOX_SIZE,
  FIXED_SCALE,
  PhysicsHarness,
  createStorage,
  directFFT,
  readBuffer,
  referenceSolve,
} from './physics-harness';

type TestResult = { name: string; passed: boolean; error?: string; details?: string };
type PhysicsReport = { done: boolean; adapterError?: string; results: TestResult[] };

declare global {
  interface Window { __PHYSICS_TEST__?: PhysicsReport }
}

const results: TestResult[] = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function near(actual: number, expected: number, tolerance: number, message: string) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message}: expected ${expected}, got ${actual}`);
  }
}

function arraysNear(actual: Float32Array, expected: Float32Array, relative: number, label: string) {
  assert(actual.length === expected.length, `${label}: length mismatch`);
  for (let index = 0; index < actual.length; index++) {
    const tolerance = relative * Math.max(1, Math.abs(expected[index]));
    if (Math.abs(actual[index] - expected[index]) > tolerance) {
      throw new Error(`${label}[${index}]: expected ${expected[index]}, got ${actual[index]}, tolerance ${tolerance}`);
    }
  }
}

async function run(name: string, test: () => Promise<string | void>) {
  try {
    const details = await test();
    results.push({ name, passed: true, details: typeof details === 'string' ? details : undefined });
    console.log(`PASS ${name}${details ? `: ${details}` : ''}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, passed: false, error: message });
    console.error(`FAIL ${name}: ${message}`);
  }
}

async function testFFT(device: GPUDevice) {
  const sizes = [1, 2, 4, 8, 16];
  for (const size of sizes) {
    const input = new Float32Array(size * size * 4);
    for (let index = 0; index < size * size; index++) {
      input[index * 4] = Math.sin(index * 0.37) + index * 0.03;
      input[index * 4 + 1] = Math.cos(index * 0.21) - index * 0.02;
      input[index * 4 + 2] = Math.sin(index * 0.13 + 1);
      input[index * 4 + 3] = Math.cos(index * 0.29 + 0.5);
    }
    const data = createStorage(device, input.byteLength, `FFT ${size}`);
    const fft = new FFT2D(device, size);
    try {
      device.queue.writeBuffer(data, 0, input);
      let encoder = device.createCommandEncoder();
      fft.transform(encoder, data, false);
      device.queue.submit([encoder.finish()]);
      const forward = new Float32Array(await readBuffer(device, data, input.byteLength));
      arraysNear(forward, directFFT(input, size, false), 0.001, `forward FFT ${size}`);

      encoder = device.createCommandEncoder();
      fft.transform(encoder, data, true);
      device.queue.submit([encoder.finish()]);
      const roundTrip = new Float32Array(await readBuffer(device, data, input.byteLength));
      arraysNear(roundTrip, input, 0.001, `FFT round trip ${size}`);
    } finally {
      fft.destroy();
      data.destroy();
    }
  }
  return `forward and inverse vs. direct DFT at sizes ${sizes.join(', ')}`;
}

async function testSpreading(device: GPUDevice) {
  const size = 32;
  const h = size === 32 ? BOX_SIZE / size : 0;
  const harness = new PhysicsHarness(device, size, 1, 0, 0, 0.5);
  try {
    const px = 16.2;
    const py = 17.1;
    harness.write('particles', new Float32Array([px, py, 0, 0.5]));
    harness.writeParams();
    const encoder = device.createCommandEncoder();
    harness.encodeSpread(encoder);
    device.queue.submit([encoder.finish()]);
    const accumulated = await harness.read('accum', size * size * 16);
    const view = new DataView(accumulated);
    const baseX = Math.floor(px / h);
    const baseY = Math.floor(py / h);
    const sigma2 = 1 / Math.PI;
    let maxError = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let expected = 0;
        if (Math.abs(x - baseX) <= 4 && Math.abs(y - baseY) <= 4) {
          const dx = (x + 0.5) * h - px;
          const dy = (y + 0.5) * h - py;
          expected = Math.exp(-(dx * dx + dy * dy) / (2 * sigma2)) / (2 * Math.PI * sigma2);
        }
        const cell = y * size + x;
        const density = view.getInt32((cell * 4 + 2) * 4, true) / FIXED_SCALE;
        const color = view.getInt32((cell * 4 + 3) * 4, true) / FIXED_SCALE;
        maxError = Math.max(maxError, Math.abs(density - expected), Math.abs(color - expected));
      }
    }
    assert(maxError < 0.0000021, `Gaussian spread max error ${maxError}`);
    return `CPU reference max absolute error ${maxError.toExponential(3)}`;
  } finally {
    harness.destroy();
  }
}

async function testAdjoint(device: GPUDevice) {
  const size = 32;
  const count = 8;
  const h = BOX_SIZE / size;
  const harness = new PhysicsHarness(device, size, count, 0, 0, 0.5);
  try {
    const initial = new Float32Array(count * 4);
    for (let index = 0; index < count; index++) {
      initial[index * 4] = 24 + (index % 4) * 7 + index * 0.13;
      initial[index * 4 + 1] = 27 + Math.floor(index / 4) * 11 + index * 0.17;
      initial[index * 4 + 2] = 0;
      initial[index * 4 + 3] = index / count;
    }
    harness.write('particles', initial);
    harness.writeParams();
    let encoder = device.createCommandEncoder();
    harness.encodeSpread(encoder);
    device.queue.submit([encoder.finish()]);
    const accumulated = await harness.read('accum', size * size * 16);
    const view = new DataView(accumulated);
    const grid = new Float32Array(size * size);
    for (let index = 0; index < grid.length; index++) {
      grid[index] = view.getInt32((index * 4 + 2) * 4, true) / FIXED_SCALE;
    }

    const velocity = new Float32Array(size * size * 4);
    for (let index = 0; index < size * size; index++) {
      velocity[index * 4] = 0.01 * (1 + 0.1 * Math.sin(index * 0.37));
    }
    harness.write('spectrum', velocity);
    harness.dt = 1;
    harness.writeParams();
    encoder = device.createCommandEncoder();
    harness.encodeInterpolate(encoder);
    device.queue.submit([encoder.finish()]);
    const advanced = new Float32Array(await harness.read('particles', initial.byteLength));

    let maxInterpolationError = 0;
    for (let index = 0; index < count; index++) {
      const px = initial[index * 4];
      const py = initial[index * 4 + 1];
      const baseX = Math.floor(px / h);
      const baseY = Math.floor(py / h);
      let expected = 0;
      for (let oy = -4; oy <= 4; oy++) {
        for (let ox = -4; ox <= 4; ox++) {
          const cellX = baseX + ox;
          const cellY = baseY + oy;
          const dx = (cellX + 0.5) * h - px;
          const dy = (cellY + 0.5) * h - py;
          const weight = Math.exp(-(dx * dx + dy * dy) / (2 / Math.PI)) / (2 * Math.PI * (1 / Math.PI));
          const wrappedX = (cellX + size) % size;
          const wrappedY = (cellY + size) % size;
          expected += h * h * weight * velocity[(wrappedY * size + wrappedX) * 4];
        }
      }
      maxInterpolationError = Math.max(maxInterpolationError,
        Math.abs(advanced[index * 4] - initial[index * 4] - expected));
    }
    assert(maxInterpolationError < 0.00001, `CPU interpolation max error ${maxInterpolationError}`);

    let particleInnerProduct = 0;
    let maxYDrift = 0;
    for (let index = 0; index < count; index++) {
      particleInnerProduct += advanced[index * 4] - initial[index * 4];
      maxYDrift = Math.max(maxYDrift, Math.abs(advanced[index * 4 + 1] - initial[index * 4 + 1]));
    }
    let gridInnerProduct = 0;
    for (let index = 0; index < grid.length; index++) {
      gridInnerProduct += grid[index] * velocity[index * 4];
    }
    gridInnerProduct *= h * h;
    near(particleInnerProduct, gridInnerProduct, 0.0005 * Math.max(0.00001, Math.abs(gridInnerProduct)),
      'spread/interpolation adjoint identity');
    assert(maxYDrift < 0.00001, `unexpected y drift ${maxYDrift}`);
    assert(Math.abs(gridInnerProduct) > 0.000001, 'adjoint test field was zero');
    return `<S·p, v> = ${particleInnerProduct.toExponential(5)}, <p, S*·v> = ${gridInnerProduct.toExponential(5)}`;
  } finally {
    harness.destroy();
  }
}

async function convolutionOnce(device: GPUDevice, mode: number) {
  const size = 8;
  const harness = new PhysicsHarness(device, size, 1, mode, 0, 0.5);
  try {
    const input = new Float32Array(size * size * 4);
    for (let index = 0; index < size * size; index++) {
      input[index * 4] = Math.sin(index * 0.31);
      input[index * 4 + 1] = Math.cos(index * 0.27);
      input[index * 4 + 2] = Math.sin(index * 0.19 + 1);
      input[index * 4 + 3] = Math.cos(index * 0.23);
    }
    harness.write('spectrum', input);
    harness.writeParams();
    const encoder = device.createCommandEncoder();
    harness.encodeSolve(encoder);
    device.queue.submit([encoder.finish()]);
    const output = new Float32Array(await harness.read('spectrum', input.byteLength));
    arraysNear(output, referenceSolve(input, size, mode), 0.0005, `convolution mode ${mode}`);

    let maxDivergence = 0;
    let maxVelocity = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = y * size + x;
        if (index === 0) continue;
        const signedX = x <= size / 2 ? x : x - size;
        const signedY = y <= size / 2 ? y : y - size;
        const kx = 2 * Math.PI * signedX / BOX_SIZE;
        const ky = 2 * Math.PI * signedY / BOX_SIZE;
        const offset = index * 4;
        const divergenceReal = kx * output[offset] + ky * output[offset + 2];
        const divergenceImag = kx * output[offset + 1] + ky * output[offset + 3];
        maxDivergence = Math.max(maxDivergence, Math.hypot(divergenceReal, divergenceImag));
        maxVelocity = Math.max(maxVelocity, Math.hypot(output[offset], output[offset + 2]));
      }
    }
    return { maxDivergence, maxVelocity };
  } finally {
    harness.destroy();
  }
}

async function testConvolution(device: GPUDevice) {
  const quasi = await convolutionOnce(device, 0);
  const truly2D = await convolutionOnce(device, 1);
  const quasiRatio = quasi.maxDivergence / Math.max(1, quasi.maxVelocity);
  const trueRatio = truly2D.maxDivergence / Math.max(1, truly2D.maxVelocity);
  assert(quasiRatio > 0.001, `Q2D longitudinal response missing: ${quasiRatio}`);
  assert(trueRatio < 0.0001, `T2D convolution is not divergence-free: ${trueRatio}`);
  return `Q2D |k·v|/|v| ${quasiRatio.toExponential(3)}, T2D ${trueRatio.toExponential(3)}`;
}

async function testHermitianNoise(device: GPUDevice) {
  const size = 8;
  const harness = new PhysicsHarness(device, size, 1, 0, 1, 0.5);
  try {
    harness.step = 7;
    harness.write('spectrum', new Float32Array(size * size * 4));
    harness.writeParams();
    const encoder = device.createCommandEncoder();
    harness.encodeSolve(encoder);
    device.queue.submit([encoder.finish()]);
    const noise = new Float32Array(await harness.read('spectrum', size * size * 16));
    let maxEnergy = 0;
    let maxSymmetryError = 0;
    let worstMode = '';
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = y * size + x;
        const opposite = ((size - y) % size) * size + (size - x) % size;
        for (const component of [0, 2]) {
          const current = index * 4 + component;
          const other = opposite * 4 + component;
          const scale = Math.max(1, Math.abs(noise[current]), Math.abs(noise[current + 1]),
            Math.abs(noise[other]), Math.abs(noise[other + 1]));
          const realError = Math.abs(noise[other] - noise[current]) / scale;
          const imaginaryError = Math.abs(noise[other + 1] + noise[current + 1]) / scale;
          const selfError = index === opposite ? Math.abs(noise[current + 1]) / scale : 0;
          const modeError = Math.max(realError, imaginaryError, selfError);
          if (modeError > maxSymmetryError) {
            maxSymmetryError = modeError;
            worstMode = `mode (${x},${y}) opposite (${(size - x) % size},${(size - y) % size}) component ${component}: ` +
              `current [${noise[current]}, ${noise[current + 1]}], opposite [${noise[other]}, ${noise[other + 1]}], ` +
              `errors real ${realError}, imaginary ${imaginaryError}, self ${selfError}`;
          }
          maxEnergy = Math.max(maxEnergy, Math.abs(noise[current]), Math.abs(noise[current + 1]));
        }
      }
    }
    assert(maxEnergy > 0, 'stochastic field is zero');
    assert(maxSymmetryError < 0.0005, `Hermitian symmetry error ${maxSymmetryError} at ${worstMode}`);
    assert(noise.slice(0, 4).every((value) => value === 0), 'k=0 noise mode is nonzero');
    return `max relative symmetry error ${maxSymmetryError.toExponential(3)}`;
  } finally {
    harness.destroy();
  }
}

async function testBrownianIntegrator(device: GPUDevice) {
  const count = 4096;
  const steps = 20;
  const dt = 0.5;
  const harness = new PhysicsHarness(device, 8, count, 2, 1, dt);
  try {
    const initial = new Float32Array(count * 4);
    let state = 123456789;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    for (let index = 0; index < count; index++) {
      initial[index * 4] = random() * BOX_SIZE;
      initial[index * 4 + 1] = random() * BOX_SIZE;
      initial[index * 4 + 3] = random();
    }
    harness.write('particles', initial);
    for (let step = 0; step < steps; step++) {
      harness.step = step;
      harness.writeParams();
      const encoder = device.createCommandEncoder();
      harness.encodeFree(encoder);
      device.queue.submit([encoder.finish()]);
    }
    const advanced = new Float32Array(await harness.read('particles', initial.byteLength));
    let msd = 0;
    for (let index = 0; index < count; index++) {
      let dx = Math.abs(advanced[index * 4] - initial[index * 4]);
      let dy = Math.abs(advanced[index * 4 + 1] - initial[index * 4 + 1]);
      dx = Math.min(dx, BOX_SIZE - dx);
      dy = Math.min(dy, BOX_SIZE - dy);
      msd += dx * dx + dy * dy;
    }
    msd /= count;
    const expected = 4 * (1 / (6 * Math.PI)) * steps * dt;
    const ratio = msd / expected;
    assert(ratio > 0.75 && ratio < 1.25, `Brownian MSD ratio ${ratio}`);
    return `MSD / (4χ₀t) = ${ratio.toFixed(4)} over ${count} particles`;
  } finally {
    harness.destroy();
  }
}

function finish(report: Omit<PhysicsReport, 'done'>) {
  window.__PHYSICS_TEST__ = { done: true, ...report };
  const passed = report.results.filter((result) => result.passed).length;
  const status = document.getElementById('status');
  if (status) status.textContent = `${passed}/${report.results.length} physics tests passed`;
}

async function main() {
  if (!navigator.gpu) {
    finish({ adapterError: 'navigator.gpu is unavailable', results });
    return;
  }
  let device: GPUDevice;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      finish({ adapterError: 'No WebGPU adapter', results });
      return;
    }
    device = await adapter.requestDevice();
  } catch (error) {
    finish({ adapterError: error instanceof Error ? error.message : String(error), results });
    return;
  }

  const validationErrors: string[] = [];
  device.addEventListener('uncapturederror', (event) => validationErrors.push(event.error.message));
  await run('FFT vs. direct DFT', () => testFFT(device));
  await run('Gaussian spreading', () => testSpreading(device));
  await run('Spread/interpolation adjoint', () => testAdjoint(device));
  await run('Q2D and T2D spectral convolution', () => testConvolution(device));
  await run('Hermitian stochastic noise', () => testHermitianNoise(device));
  await run('Brownian integrator statistics', () => testBrownianIntegrator(device));
  await run('WebGPU validation', async () => {
    assert(validationErrors.length === 0, validationErrors.join('\n'));
    return 'no validation errors';
  });
  finish({ results });
}

void main();
