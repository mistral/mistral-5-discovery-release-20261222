export const MIN_PARTICLES = 512;
export const MAX_PARTICLES = 1_000_000;
export const PARTICLE_SLIDER_STEPS = 1000;

const PARTICLE_STEP = 256;
const LOG_MIN = Math.log(MIN_PARTICLES);
const LOG_SPAN = Math.log(MAX_PARTICLES) - LOG_MIN;

export function sliderToParticleCount(value: number) {
  const fraction = Math.min(1, Math.max(0, value / PARTICLE_SLIDER_STEPS));
  if (fraction <= 0) return MIN_PARTICLES;
  if (fraction >= 1) return MAX_PARTICLES;
  const exact = Math.exp(LOG_MIN + fraction * LOG_SPAN);
  return Math.max(MIN_PARTICLES, Math.round(exact / PARTICLE_STEP) * PARTICLE_STEP);
}

export function particleCountToSlider(count: number) {
  const clamped = Math.min(MAX_PARTICLES, Math.max(MIN_PARTICLES, count));
  return Math.round(Math.log(clamped / MIN_PARTICLES) / LOG_SPAN * PARTICLE_SLIDER_STEPS);
}
