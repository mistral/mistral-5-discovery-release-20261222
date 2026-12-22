import './style.css';
import { appTemplate } from './template';
import { Quasi2DRenderer, type FieldMode } from './renderer';
import { sliderToParticleCount } from './particle-scale';
import {
  Quasi2DSimulation,
  type HydroMode,
  type Preset,
  type SimulationMetrics,
} from './simulation';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing app mount.');
app.innerHTML = appTemplate;

function element<T extends HTMLElement = HTMLElement>(id: string) {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing #${id}`);
  return result as T;
}

const canvas = element<HTMLCanvasElement>('gpu-canvas');
const loading = element('loading-screen');
const gpuStatus = element('gpu-status');
const toast = element('toast');
let toastTimer = 0;

function showToast(message: string, duration = 3600) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('is-visible');
  toastTimer = window.setTimeout(() => {
    toast.classList.remove('is-visible');
    toast.textContent = '';
  }, duration);
}

function showFatal(message: string) {
  loading.classList.remove('is-hidden', 'hidden');
  loading.innerHTML = `<p class="loading-title">Unable to start WebGPU</p><p class="loading-detail">${message}</p>`;
  gpuStatus.textContent = 'Unavailable';
}

const modeCopy: Record<HydroMode, { kicker: string; description: string }> = {
  q2d: {
    kicker: 'Q2D / Compressible interface',
    description: 'A 2D cut through 3D Stokes flow. Momentum leaks out of plane, leaving a compressible in-plane response.',
  },
  t2d: {
    kicker: 'T2D / Incompressible film',
    description: 'A true 2D Stokes film. The in-plane flow is divergence-free and mean mixing follows Fick’s law.',
  },
  free: {
    kicker: 'FREE / Independent walkers',
    description: 'No hydrodynamic coupling. Every colloid follows an independent Brownian trajectory.',
  },
};

const fieldLabels: Record<FieldMode, string> = {
  species: 'The space between particles',
  density: 'Relative number density · c / c₀',
  velocity: 'Correlated thermal velocity · |v|',
  divergence: 'In-plane divergence · ∇ · v',
};

const algorithmCopy = {
  spread: '01 / Spread — Gaussian forces and the Quasi2D thermal drift accumulate on a 128² periodic mesh.',
  fft: '02 / FFT — A radix-2 Stockham transform maps both force components into Fourier space on the GPU.',
  solve: '03 / Solve — G(k) projects the force and Hermitian noise adds thermal fluctuations. Q2D keeps its compressible longitudinal mode.',
  gather: '04 / Gather — The adjoint Gaussian stencil interpolates velocity back to particles, then advances their positions.',
};

function erfcApproximation(x: number) {
  const t = 1 / (1 + 0.5 * x);
  const polynomial = 1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))));
  const erfcx = t * Math.exp(-1.26551223 + t * polynomial);
  return erfcx * Math.exp(-x * x);
}

function drawResponseChart(simulation: Quasi2DSimulation) {
  const chart = element<HTMLCanvasElement>('response-chart');
  const context = chart.getContext('2d');
  if (!context) return;
  const { width, height } = chart;
  context.clearRect(0, 0, width, height);
  const margin = { left: 48, right: 18, top: 22, bottom: 34 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const minX = Math.log10(0.03);
  const maxX = Math.log10(3);
  const maxY = Math.log10(100);
  const xMap = (k: number) => margin.left + (Math.log10(k) - minX) / (maxX - minX) * plotWidth;
  const yMap = (value: number) => margin.top + (1 - Math.log10(Math.max(1, value)) / maxY) * plotHeight;

  context.font = '18px monospace';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (const value of [1, 10, 100]) {
    const y = yMap(value);
    context.strokeStyle = 'rgba(210,235,220,0.10)';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(margin.left, y);
    context.lineTo(width - margin.right, y);
    context.stroke();
    context.fillStyle = 'rgba(210,225,215,0.48)';
    context.fillText(String(value), margin.left - 10, y);
  }
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const value of [0.1, 1, 3]) {
    const x = xMap(value);
    context.fillStyle = 'rgba(210,225,215,0.48)';
    context.fillText(String(value), x, height - margin.bottom + 10);
  }

  const concentration = simulation.concentration;
  const hydrodynamicLength = 2 / (3 * Math.PI * concentration);
  const ratio = (k: number) => {
    if (simulation.mode !== 'q2d') return 1;
    const kp = k / Math.sqrt(Math.PI);
    const c1 = 0.5 * (0.5 + kp * kp) * erfcApproximation(kp)
      - k / (2 * Math.PI) * Math.exp(-kp * kp);
    return 1 + 4 * Math.max(0, c1) / (k * hydrodynamicLength);
  };

  const gradient = context.createLinearGradient(0, margin.top, 0, height - margin.bottom);
  gradient.addColorStop(0, 'rgba(147,237,202,0.24)');
  gradient.addColorStop(1, 'rgba(147,237,202,0.00)');
  context.beginPath();
  context.moveTo(xMap(0.03), yMap(1));
  for (let index = 0; index <= 120; index++) {
    const k = 10 ** (minX + index / 120 * (maxX - minX));
    context.lineTo(xMap(k), yMap(ratio(k)));
  }
  context.lineTo(xMap(3), yMap(1));
  context.closePath();
  context.fillStyle = gradient;
  context.fill();

  context.beginPath();
  for (let index = 0; index <= 120; index++) {
    const k = 10 ** (minX + index / 120 * (maxX - minX));
    const x = xMap(k);
    const y = yMap(ratio(k));
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.strokeStyle = simulation.mode === 'q2d' ? '#93edca' : '#f18d79';
  context.lineWidth = 3;
  context.stroke();

  context.setLineDash([7, 7]);
  context.strokeStyle = 'rgba(225,235,225,0.28)';
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(margin.left, yMap(1));
  context.lineTo(width - margin.right, yMap(1));
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = 'rgba(225,235,225,0.55)';
  context.font = '17px monospace';
  context.textAlign = 'left';
  context.fillText('χc / χ₀', margin.left + 8, margin.top + 4);
}

function drawMSDChart(history: SimulationMetrics[], simulation: Quasi2DSimulation) {
  const chart = element<HTMLCanvasElement>('msd-chart');
  const context = chart.getContext('2d');
  if (!context) return;
  const { width, height } = chart;
  context.clearRect(0, 0, width, height);
  const margin = { left: 48, right: 18, top: 22, bottom: 34 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const maxTime = Math.max(10, history.at(-1)?.time ?? 0);
  const maxValue = Math.max(10, ...history.map((item) => item.msd)) * 1.12;
  const xMap = (time: number) => margin.left + time / maxTime * plotWidth;
  const yMap = (value: number) => margin.top + (1 - value / maxValue) * plotHeight;

  context.font = '18px monospace';
  context.fillStyle = 'rgba(210,225,215,0.48)';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (let index = 0; index <= 2; index++) {
    const value = maxValue * index / 2;
    const y = yMap(value);
    context.strokeStyle = 'rgba(210,235,220,0.10)';
    context.beginPath();
    context.moveTo(margin.left, y);
    context.lineTo(width - margin.right, y);
    context.stroke();
    context.fillText(value.toFixed(0), margin.left - 10, y);
  }

  if (simulation.chi0 > 0) {
    context.setLineDash([7, 7]);
    context.strokeStyle = 'rgba(225,235,225,0.25)';
    context.beginPath();
    context.moveTo(xMap(0), yMap(0));
    context.lineTo(xMap(maxTime), yMap(4 * simulation.chi0 * maxTime));
    context.stroke();
    context.setLineDash([]);
  }
  if (history.length > 1) {
    const gradient = context.createLinearGradient(0, margin.top, 0, height - margin.bottom);
    gradient.addColorStop(0, 'rgba(121,217,220,0.20)');
    gradient.addColorStop(1, 'rgba(121,217,220,0.00)');
    context.beginPath();
    context.moveTo(xMap(history[0].time), yMap(0));
    for (const item of history) context.lineTo(xMap(item.time), yMap(item.msd));
    context.lineTo(xMap(history.at(-1)!.time), yMap(0));
    context.closePath();
    context.fillStyle = gradient;
    context.fill();
    context.beginPath();
    history.forEach((item, index) => {
      if (index === 0) context.moveTo(xMap(item.time), yMap(item.msd));
      else context.lineTo(xMap(item.time), yMap(item.msd));
    });
    context.strokeStyle = '#79d9dc';
    context.lineWidth = 3;
    context.stroke();
  }
}

async function start() {
  if (!navigator.gpu) {
    showFatal('This browser does not expose navigator.gpu. Try a current Chrome or Edge release.');
    return;
  }
  gpuStatus.textContent = 'Requesting GPU adapter';
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    showFatal('No compatible GPU adapter was found.');
    return;
  }
  gpuStatus.textContent = 'Creating GPU device';
  const device = await adapter.requestDevice();
  gpuStatus.textContent = 'Compiling simulation pipelines';
  device.addEventListener('uncapturederror', (event) => {
    console.error('WebGPU error:', event.error.message);
    showToast(`WebGPU: ${event.error.message}`, 8000);
  });
  device.lost.then((info) => {
    console.error('WebGPU device lost:', info.message);
    showFatal(info.message || 'The GPU device was lost.');
  });

  const simulation = new Quasi2DSimulation(device, {
    mode: 'q2d', preset: 'mixing', particleCount: 32000, temperature: 1, seed: 1802,
  });
  const renderer = new Quasi2DRenderer(device, canvas);
  gpuStatus.textContent = 'WebGPU / Live';

  let running = true;
  let fieldMode: FieldMode = 'species';
  let flow = false;
  let trails = false;
  let speed = 1;
  let speedCredit = 0;
  let singleStep = false;
  let frameCount = 0;
  let fpsTime = performance.now();
  let previousTime = performance.now();
  let msdHistory: SimulationMetrics[] = [];
  let pointerActive = false;
  let pointer = { x: 0, y: 0, radius: 5 };
  let previousPointer = { x: 0, y: 0 };

  const updateMetrics = () => {
    element('time-value').textContent = simulation.time.toFixed(2);
    element('particle-count').textContent = simulation.particleCount.toLocaleString();
    element('packing-value').textContent = `φ ${simulation.packingFraction.toFixed(2)}`;
  };

  const setPressed = (selector: string, attribute: string, value: string) => {
    document.querySelectorAll<HTMLButtonElement>(selector).forEach((button) => {
      const active = button.dataset[attribute] === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  };

  const refresh = () => {
    const encoder = device.createCommandEncoder();
    simulation.spectralDiagnostics = fieldMode === 'divergence';
    simulation.encodeRefresh(encoder);
    renderer.encode(encoder, simulation, fieldMode, flow, trails, pointerActive ? pointer : null);
    device.queue.submit([encoder.finish()]);
    msdHistory = [];
    drawMSDChart(msdHistory, simulation);
    drawResponseChart(simulation);
    updateMetrics();
  };

  const updatePlayButton = () => {
    const button = element('play-button');
    button.setAttribute('aria-pressed', String(running));
    button.setAttribute('aria-label', running ? 'Pause simulation' : 'Resume simulation');
    const glyph = button.querySelector<HTMLElement>('.play-glyph');
    const label = button.querySelector<HTMLElement>('.play-label');
    if (glyph) glyph.textContent = running ? 'Ⅱ' : '▶';
    if (label) label.textContent = running ? 'Pause' : 'Resume';
  };

  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.mode as HydroMode;
      simulation.reset({ mode });
      setPressed('[data-mode]', 'mode', mode);
      element('mode-kicker').textContent = modeCopy[mode].kicker;
      element('mode-description').textContent = modeCopy[mode].description;
      refresh();
      showToast(`${modeCopy[mode].kicker} — same seed, new physics.`);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-field]').forEach((button) => {
    button.addEventListener('click', () => {
      fieldMode = button.dataset.field as FieldMode;
      setPressed('[data-field]', 'field', fieldMode);
      element('field-readout-label').textContent = fieldLabels[fieldMode];
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => {
      const preset = button.dataset.preset as Preset;
      simulation.reset({ preset });
      setPressed('[data-preset]', 'preset', preset);
      refresh();
      const message = preset === 'mixing'
        ? 'A sharp color front with uniform total density.'
        : preset === 'density'
          ? 'A dense central stripe; compare its spreading across models.'
          : 'A uniform equilibrium suspension with two random species labels.';
      showToast(message);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-algorithm]').forEach((button) => {
    button.addEventListener('click', () => {
      const key = button.dataset.algorithm as keyof typeof algorithmCopy;
      showToast(algorithmCopy[key], 5200);
    });
  });

  element('play-button').addEventListener('click', () => {
    running = !running;
    updatePlayButton();
  });
  element('step-button').addEventListener('click', () => {
    running = false;
    singleStep = true;
    updatePlayButton();
  });
  element('reset-button').addEventListener('click', () => {
    simulation.reset();
    refresh();
    showToast('Initial condition restored.');
  });
  element('new-seed-button').addEventListener('click', () => {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    simulation.reset({ seed });
    refresh();
    showToast(`New realization / seed ${seed}.`);
  });

  element<HTMLButtonElement>('about-button').addEventListener('click', () => {
    element<HTMLDialogElement>('about-dialog').showModal();
  });
  element<HTMLButtonElement>('about-close').addEventListener('click', () => {
    element<HTMLDialogElement>('about-dialog').close();
  });
  const aboutDialog = element<HTMLDialogElement>('about-dialog');
  aboutDialog.addEventListener('click', (event) => {
    if (event.target === aboutDialog) aboutDialog.close();
  });

  const temperatureSlider = element<HTMLInputElement>('temperature-slider');
  temperatureSlider.addEventListener('input', () => {
    simulation.temperature = Number(temperatureSlider.value);
    element('temperature-value').textContent = simulation.temperature.toFixed(2);
  });
  const particlesSlider = element<HTMLInputElement>('particles-slider');
  const selectedParticleCount = () => sliderToParticleCount(Number(particlesSlider.value));
  particlesSlider.addEventListener('input', () => {
    const count = selectedParticleCount();
    element('particles-value').textContent = count.toLocaleString();
    particlesSlider.setAttribute('aria-valuetext', `${count.toLocaleString()} particles`);
  });
  particlesSlider.addEventListener('change', () => {
    simulation.reset({ particleCount: selectedParticleCount() });
    refresh();
  });
  const speedSlider = element<HTMLInputElement>('speed-slider');
  speedSlider.addEventListener('input', () => {
    speed = Number(speedSlider.value);
    element('speed-value').textContent = `${speed.toFixed(2)}×`;
  });
  element<HTMLInputElement>('trails-toggle').addEventListener('change', (event) => {
    trails = (event.currentTarget as HTMLInputElement).checked;
  });
  element<HTMLInputElement>('flow-toggle').addEventListener('change', (event) => {
    flow = (event.currentTarget as HTMLInputElement).checked;
  });

  const pointerPosition = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width * simulation.boxSize,
      y: (1 - (event.clientY - bounds.top) / bounds.height) * simulation.boxSize,
    };
  };
  canvas.addEventListener('pointerdown', (event) => {
    pointerActive = true;
    pointer = { ...pointerPosition(event), radius: 5 };
    previousPointer = pointer;
    canvas.setPointerCapture(event.pointerId);
    simulation.setPointer(pointer.x, pointer.y, 0, 0, true);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointerActive) return;
    const next = pointerPosition(event);
    let dx = next.x - previousPointer.x;
    let dy = next.y - previousPointer.y;
    dx -= simulation.boxSize * Math.round(dx / simulation.boxSize);
    dy -= simulation.boxSize * Math.round(dy / simulation.boxSize);
    const scale = 95;
    const fx = Math.max(-260, Math.min(260, dx * scale));
    const fy = Math.max(-260, Math.min(260, dy * scale));
    pointer = { ...next, radius: 5 };
    simulation.setPointer(pointer.x, pointer.y, fx, fy, true);
    previousPointer = next;
  });
  const releasePointer = () => {
    pointerActive = false;
    simulation.releasePointer();
  };
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('lostpointercapture', releasePointer);

  const submitSteps = (count: number) => {
    simulation.spectralDiagnostics = fieldMode === 'divergence';
    for (let index = 0; index < count; index++) {
      const encoder = device.createCommandEncoder();
      simulation.encodeStep(encoder);
      device.queue.submit([encoder.finish()]);
    }
  };

  refresh();
  requestAnimationFrame(() => loading.classList.add('is-hidden'));

  const frame = (now: number) => {
    const elapsed = Math.min(100, now - previousTime);
    previousTime = now;
    let steps = 0;
    if (running) {
      speedCredit += elapsed / (1000 / 60) * speed;
      steps = Math.min(4, Math.floor(speedCredit));
      if (steps > 0) {
        submitSteps(steps);
        speedCredit -= steps;
      }
    } else if (singleStep) {
      submitSteps(1);
      singleStep = false;
      steps = 1;
    }

    const encoder = device.createCommandEncoder();
    renderer.encode(encoder, simulation, fieldMode, flow, trails, pointerActive ? pointer : null);
    device.queue.submit([encoder.finish()]);
    frameCount++;
    if (now - fpsTime > 700) {
      element('fps-value').textContent = Math.round(frameCount * 1000 / (now - fpsTime)).toString();
      frameCount = 0;
      fpsTime = now;
    }
    element('time-value').textContent = simulation.time.toFixed(2);

    if (steps > 0 && simulation.step % 30 === 0) {
      void simulation.readMetrics().then((metrics) => {
        if (!metrics) return;
        msdHistory.push(metrics);
        if (msdHistory.length > 140) msdHistory.shift();
        element('msd-value').textContent = metrics.msd.toFixed(2);
        element('msd-value').title = `MSD / 4χ₀t = ${metrics.normalizedMSD.toFixed(3)}`;
        drawMSDChart(msdHistory, simulation);
      });
    }
    requestAnimationFrame(frame);
  };
  updateMetrics();
  updatePlayButton();
  drawResponseChart(simulation);
  requestAnimationFrame(frame);
}

void start().catch((error: unknown) => {
  console.error(error);
  showFatal(error instanceof Error ? error.message : 'Unknown initialization error.');
});
