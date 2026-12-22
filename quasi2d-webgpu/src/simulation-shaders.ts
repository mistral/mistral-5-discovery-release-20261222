export const simulationShader = /* wgsl */ `
struct Params {
  info: vec4<u32>,
  physics: vec4<f32>,
  kernel: vec4<f32>,
  flags: vec4<u32>,
  pointer: vec4<f32>,
  pointerInfo: vec4<f32>,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> particles: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> accum: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> spectrum: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> fieldA: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> fieldB: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(7) var<storage, read_write> derivatives: array<vec4<f32>>;

const PI: f32 = 3.14159265358979323846;
const TRAIL_LENGTH: u32 = 128u;

fn wrapIndex(value: i32, size: i32) -> u32 {
  var wrapped = value % size;
  if (wrapped < 0) { wrapped += size; }
  return u32(wrapped);
}

fn addFixed(index: u32, value: f32) {
  let scaled = i32(round(value * params.pointerInfo.y));
  atomicAdd(&accum[index], bitcast<u32>(scaled));
}

fn readFixed(index: u32) -> f32 {
  return f32(bitcast<i32>(atomicLoad(&accum[index]))) / params.pointerInfo.y;
}

fn hashUint(input: u32) -> u32 {
  var state = input * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  state = (word >> 22u) ^ word;
  return state;
}

fn randomFloat(seed: u32) -> f32 {
  return f32(hashUint(seed) >> 8u) * (1.0 / 16777216.0);
}

fn gaussian(seed: u32) -> f32 {
  let u1 = max(randomFloat(seed), 0.000001);
  let u2 = randomFloat(seed + 101003u);
  return sqrt(-2.0 * log(u1)) * cos(2.0 * PI * u2);
}

fn erfcx(x: f32) -> f32 {
  let t = 1.0 / (1.0 + 0.5 * x);
  let polynomial = 1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))));
  return t * exp(-1.26551223 + t * polynomial);
}

fn kernelCoefficients(k2: f32) -> vec2<f32> {
  if (params.flags.x == 1u) {
    return vec2<f32>(0.0, 1.0 / (k2 * k2));
  }
  let k = sqrt(k2);
  let kp = k * params.kernel.x * 0.5641895835;
  let invK3 = 1.0 / (k2 * k);
  let exponentialErfc = erfcx(kp);
  let fk = 0.5 * invK3 * (exponentialErfc * (0.5 + kp * kp) - kp * 0.5641895835);
  let gk = 0.5 * invK3 * exponentialErfc;
  return vec2<f32>(max(fk, 0.0), max(gk, 0.0));
}

fn projectVector(k: vec2<f32>, value: vec2<f32>, fk: f32, gk: f32) -> vec2<f32> {
  let perpendicular = vec2<f32>(k.y, -k.x);
  return k.y * gk * dot(value, perpendicular) * vec2<f32>(1.0, 0.0)
    - k.x * gk * dot(value, perpendicular) * vec2<f32>(0.0, 1.0)
    + fk * dot(value, k) * k;
}

@compute @workgroup_size(64)
fn clearAccum(@builtin(global_invocation_id) id: vec3<u32>) {
  let count = params.info.x * params.info.x * 4u;
  if (id.x >= count) { return; }
  atomicStore(&accum[id.x], 0u);
}

@compute @workgroup_size(64)
fn clearSpectrum(@builtin(global_invocation_id) id: vec3<u32>) {
  let count = params.info.x * params.info.x;
  if (id.x >= count) { return; }
  spectrum[id.x] = vec4<f32>(0.0);
  fieldA[id.x] = vec4<f32>(0.0);
  fieldB[id.x] = vec4<f32>(0.0);
  derivatives[id.x] = vec4<f32>(0.0);
}

@compute @workgroup_size(64)
fn spreadParticles(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= params.info.y) { return; }
  let particle = particles[id.x];
  let n = i32(params.info.x);
  let support = i32(params.flags.y);
  let h = params.physics.w / f32(n);
  let base = vec2<i32>(floor(particle.xy / h));
  let sigma2 = params.kernel.y;
  let normalization = 1.0 / (2.0 * PI * sigma2);
  let speciesSign = select(-1.0, 1.0, particle.z < 0.5);

  for (var oy = -support; oy <= support; oy++) {
    for (var ox = -support; ox <= support; ox++) {
      let cell = base + vec2<i32>(ox, oy);
      let center = (vec2<f32>(f32(cell.x), f32(cell.y)) + vec2<f32>(0.5)) * h;
      let delta = center - particle.xy;
      let weight = normalization * exp(-dot(delta, delta) / (2.0 * sigma2));
      let x = wrapIndex(cell.x, n);
      let y = wrapIndex(cell.y, n);
      let index = (y * u32(n) + x) * 4u;
      if (params.flags.x == 0u && params.physics.z > 0.0) {
        let force = params.physics.z * delta * weight / sigma2;
        addFixed(index, force.x);
        addFixed(index + 1u, force.y);
      }
      if (params.info.y <= 131072u) {
        addFixed(index + 2u, weight);
        addFixed(index + 3u, weight * speciesSign);
      }
    }
  }

  if (params.info.y > 131072u) {
    let gridPosition = particle.xy / h - vec2<f32>(0.5);
    let nearest = vec2<i32>(floor(gridPosition));
    let fraction = fract(gridPosition);
    for (var oy = 0; oy <= 1; oy++) {
      for (var ox = 0; ox <= 1; ox++) {
        let cell = nearest + vec2<i32>(ox, oy);
        let x = wrapIndex(cell.x, n);
        let y = wrapIndex(cell.y, n);
        let index = (y * u32(n) + x) * 4u;
        let weightX = select(1.0 - fraction.x, fraction.x, ox == 1);
        let weightY = select(1.0 - fraction.y, fraction.y, oy == 1);
        let weight = weightX * weightY / (h * h);
        addFixed(index + 2u, weight);
        addFixed(index + 3u, weight * speciesSign);
      }
    }
  }
}

@compute @workgroup_size(64)
fn prepareSpectrum(@builtin(global_invocation_id) id: vec3<u32>) {
  let n = params.info.x;
  let count = n * n;
  if (id.x >= count) { return; }
  let x = id.x % n;
  let y = id.x / n;
  let base = id.x * 4u;
  var force = vec2<f32>(readFixed(base), readFixed(base + 1u));

  if (params.flags.z != 0u && params.flags.x != 2u) {
    let h = params.physics.w / f32(n);
    let center = (vec2<f32>(f32(x), f32(y)) + vec2<f32>(0.5)) * h;
    var delta = center - params.pointer.xy;
    delta -= params.physics.w * round(delta / params.physics.w);
    let radius = params.pointerInfo.x;
    let envelope = exp(-dot(delta, delta) / (2.0 * radius * radius))
      / (2.0 * PI * radius * radius);
    force += params.pointer.zw * envelope;
  }
  spectrum[id.x] = vec4<f32>(force.x, 0.0, force.y, 0.0);
}

@compute @workgroup_size(64)
fn solveSpectral(@builtin(global_invocation_id) id: vec3<u32>) {
  let n = params.info.x;
  let count = n * n;
  if (id.x >= count) { return; }
  if (id.x == 0u) {
    spectrum[0] = vec4<f32>(0.0);
    return;
  }

  let x = i32(id.x % n);
  let y = i32(id.x / n);
  let signedX = select(x - i32(n), x, x <= i32(n / 2u));
  let signedY = select(y - i32(n), y, y <= i32(n / 2u));
  let k = 2.0 * PI * vec2<f32>(f32(signedX), f32(signedY)) / params.physics.w;
  let k2 = dot(k, k);
  let coefficients = kernelCoefficients(k2);
  let fk = coefficients.x / params.kernel.z;
  let gk = coefficients.y / params.kernel.z;
  let source = spectrum[id.x];
  let realVelocity = projectVector(k, vec2<f32>(source.x, source.z), fk, gk);
  let imaginaryVelocity = projectVector(k, vec2<f32>(source.y, source.w), fk, gk);
  var velocity = vec4<f32>(realVelocity.x, imaginaryVelocity.x, realVelocity.y, imaginaryVelocity.y);

  if (params.physics.z > 0.0) {
    let oppositeX = (i32(n) - x) % i32(n);
    let oppositeY = (i32(n) - y) % i32(n);
    let opposite = u32(oppositeY) * n + u32(oppositeX);
    let canonical = min(id.x, opposite);
    let selfConjugate = id.x == opposite;
    let noiseSeed = params.info.w ^ (params.info.z * 2654435761u) ^ (canonical * 2246822519u);
    var noiseG = vec2<f32>(gaussian(noiseSeed + 11u), gaussian(noiseSeed + 23u)) * 0.7071067812;
    var noiseF = vec2<f32>(gaussian(noiseSeed + 37u), gaussian(noiseSeed + 41u)) * 0.7071067812;
    if (selfConjugate) {
      noiseG = vec2<f32>(noiseG.x * 1.4142135624, 0.0);
      noiseF = vec2<f32>(noiseF.x * 1.4142135624, 0.0);
    }

    let canonicalX = i32(canonical % n);
    let canonicalY = i32(canonical / n);
    let signedCanonicalX = select(canonicalX - i32(n), canonicalX, canonicalX <= i32(n / 2u));
    let signedCanonicalY = select(canonicalY - i32(n), canonicalY, canonicalY <= i32(n / 2u));
    let canonicalK = 2.0 * PI * vec2<f32>(f32(signedCanonicalX), f32(signedCanonicalY)) / params.physics.w;
    let raw = kernelCoefficients(dot(canonicalK, canonicalK));
    let transverse = sqrt(raw.y) * noiseG;
    let longitudinal = sqrt(raw.x) * noiseF;
    let noiseX = transverse * canonicalK.y + longitudinal * canonicalK.x;
    let noiseY = transverse * -canonicalK.x + longitudinal * canonicalK.y;
    var stochastic = vec4<f32>(noiseX.x, noiseX.y, noiseY.x, noiseY.y);
    if (id.x != canonical) {
      stochastic = vec4<f32>(stochastic.x, -stochastic.y, stochastic.z, -stochastic.w);
    }
    velocity += params.pointerInfo.w * stochastic;
  }
  spectrum[id.x] = velocity;
}

@compute @workgroup_size(64)
fn spectralDerivatives(@builtin(global_invocation_id) id: vec3<u32>) {
  let n = params.info.x;
  if (id.x >= n * n) { return; }
  let x = i32(id.x % n);
  let y = i32(id.x / n);
  let signedX = select(x - i32(n), x, x <= i32(n / 2u));
  let signedY = select(y - i32(n), y, y <= i32(n / 2u));
  let k = 2.0 * PI * vec2<f32>(f32(signedX), f32(signedY)) / params.physics.w;
  let source = spectrum[id.x];
  let divergenceReal = -(k.x * source.y + k.y * source.w);
  let divergenceImag = k.x * source.x + k.y * source.z;
  let vorticityReal = -k.x * source.w + k.y * source.y;
  let vorticityImag = k.x * source.z - k.y * source.x;
  derivatives[id.x] = vec4<f32>(divergenceReal, divergenceImag, vorticityReal, vorticityImag);
}

@compute @workgroup_size(64)
fn interpolateAndAdvance(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= params.info.y) { return; }
  var particle = particles[id.x];
  let n = i32(params.info.x);
  let support = i32(params.flags.y);
  let h = params.physics.w / f32(n);
  let base = vec2<i32>(floor(particle.xy / h));
  let sigma2 = params.kernel.y;
  let normalization = 1.0 / (2.0 * PI * sigma2);
  var velocity = vec2<f32>(0.0);

  for (var oy = -support; oy <= support; oy++) {
    for (var ox = -support; ox <= support; ox++) {
      let cell = base + vec2<i32>(ox, oy);
      let center = (vec2<f32>(f32(cell.x), f32(cell.y)) + vec2<f32>(0.5)) * h;
      let delta = center - particle.xy;
      let weight = normalization * exp(-dot(delta, delta) / (2.0 * sigma2));
      let x = wrapIndex(cell.x, n);
      let y = wrapIndex(cell.y, n);
      let value = spectrum[y * u32(n) + x];
      velocity += weight * vec2<f32>(value.x, value.z);
    }
  }
  velocity *= h * h;
  let nextPosition = particle.xy + velocity * params.physics.x;
  let wrappedPosition = fract(nextPosition / params.physics.w) * params.physics.w;
  particle = vec4<f32>(wrappedPosition.x, wrappedPosition.y, particle.z, particle.w);
  particles[id.x] = particle;
}

@compute @workgroup_size(64)
fn advanceFree(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= params.info.y) { return; }
  var particle = particles[id.x];
  let seed = params.info.w ^ (params.info.z * 2654435761u) ^ (id.x * 3266489917u);
  let displacement = sqrt(2.0 * params.kernel.w * params.physics.x)
    * vec2<f32>(gaussian(seed + 5u), gaussian(seed + 9u));
  let nextPosition = particle.xy + displacement;
  let wrappedPosition = fract(nextPosition / params.physics.w) * params.physics.w;
  particle = vec4<f32>(wrappedPosition.x, wrappedPosition.y, particle.z, particle.w);
  particles[id.x] = particle;
}

fn velocityAt(x: i32, y: i32) -> vec2<f32> {
  let n = i32(params.info.x);
  let index = wrapIndex(y, n) * u32(n) + wrapIndex(x, n);
  let value = spectrum[index];
  return vec2<f32>(value.x, value.z);
}

@compute @workgroup_size(64)
fn buildField(@builtin(global_invocation_id) id: vec3<u32>) {
  let n = params.info.x;
  let count = n * n;
  if (id.x >= count) { return; }
  let x = i32(id.x % n);
  let y = i32(id.x / n);
  let base = id.x * 4u;
  let density = readFixed(base + 2u) * params.pointerInfo.z;
  let color = readFixed(base + 3u) * params.pointerInfo.z;
  let velocity = velocityAt(x, y);
  let h = params.physics.w / f32(n);
  let dx = (velocityAt(x + 1, y) - velocityAt(x - 1, y)) / (2.0 * h);
  let dy = (velocityAt(x, y + 1) - velocityAt(x, y - 1)) / (2.0 * h);
  var divergence = dx.x + dy.y;
  var vorticity = dx.y - dy.x;
  if (params.flags.w != 0u) {
    let spectral = derivatives[id.x];
    divergence = spectral.x;
    vorticity = spectral.z;
  }
  fieldA[id.x] = vec4<f32>(density, color, velocity);
  fieldB[id.x] = vec4<f32>(divergence, vorticity, length(velocity), 0.0);
}

@compute @workgroup_size(1)
fn recordTrail() {
  if (params.info.z % 4u != 0u || params.info.y == 0u) { return; }
  let head = (params.info.z / 4u) % TRAIL_LENGTH;
  let particle = particles[0];
  trail[head] = vec4<f32>(particle.xy, 1.0, particle.z);
}
`;
