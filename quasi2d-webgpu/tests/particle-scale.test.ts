import { describe, expect, it } from 'vitest';
import {
  MAX_PARTICLES,
  MIN_PARTICLES,
  PARTICLE_SLIDER_STEPS,
  particleCountToSlider,
  sliderToParticleCount,
} from '../src/particle-scale';

describe('logarithmic particle scale', () => {
  it('preserves exact endpoints and clamps out-of-range values', () => {
    expect(sliderToParticleCount(-10)).toBe(MIN_PARTICLES);
    expect(sliderToParticleCount(0)).toBe(MIN_PARTICLES);
    expect(sliderToParticleCount(PARTICLE_SLIDER_STEPS)).toBe(MAX_PARTICLES);
    expect(sliderToParticleCount(PARTICLE_SLIDER_STEPS + 10)).toBe(MAX_PARTICLES);
  });

  it('round-trips the default particle count', () => {
    const slider = particleCountToSlider(32000);
    expect(sliderToParticleCount(slider)).toBe(32000);
  });

  it('places the midpoint near the geometric rather than arithmetic mean', () => {
    const midpoint = sliderToParticleCount(PARTICLE_SLIDER_STEPS / 2);
    const geometricMean = Math.sqrt(MIN_PARTICLES * MAX_PARTICLES);
    expect(Math.abs(midpoint - geometricMean)).toBeLessThan(256);
    expect(midpoint).toBeLessThan((MIN_PARTICLES + MAX_PARTICLES) / 10);
  });

  it('is monotonic and stays within the simulation capacity', () => {
    let previous = 0;
    for (let slider = 0; slider <= PARTICLE_SLIDER_STEPS; slider++) {
      const count = sliderToParticleCount(slider);
      expect(count).toBeGreaterThanOrEqual(previous);
      expect(count).toBeGreaterThanOrEqual(MIN_PARTICLES);
      expect(count).toBeLessThanOrEqual(MAX_PARTICLES);
      previous = count;
    }
  });

  it('uses 256-particle increments away from the exact endpoints', () => {
    for (let slider = 1; slider < PARTICLE_SLIDER_STEPS; slider++) {
      expect(sliderToParticleCount(slider) % 256).toBe(0);
    }
  });

  it('inverts representative counts within slider quantization tolerance', () => {
    for (const count of [512, 2048, 4096, 32000, 128000, 1000000]) {
      const mapped = sliderToParticleCount(particleCountToSlider(count));
      expect(Math.abs(mapped - count) / count).toBeLessThan(0.01);
    }
  });
});
