import { PARTICLE_SLIDER_STEPS, particleCountToSlider } from './particle-scale';

export const appTemplate = `
  <a class="skip-link" href="#main-content">Skip to the simulation</a>

  <div class="app-shell">
    <header class="site-header">
      <a class="brand" href="#main-content" aria-label="Quasi–2D, back to the simulation">
        <span class="brand-mark" aria-hidden="true"><i></i><i></i></span>
        <span class="brand-word">Quasi<span>–2D</span></span>
      </a>

      <nav class="source-links" aria-label="Original research sources">
        <a href="https://arxiv.org/abs/1802.07356" target="_blank" rel="noreferrer">
          <span class="source-label">Paper</span>
          <span class="source-url">arxiv.org/abs/1802.07356</span>
          <span class="source-arrow" aria-hidden="true">↗</span>
        </a>
      </nav>

      <button id="about-button" class="about-button" type="button" aria-haspopup="dialog" aria-controls="about-dialog">
        About this study <span aria-hidden="true">↗</span>
      </button>
    </header>

    <main id="main-content">
      <section class="intro" aria-labelledby="page-title">
        <div class="intro-heading">
          <p class="eyebrow"><span>Interactive study</span><span class="eyebrow-rule" aria-hidden="true"></span><span>No. 01 / Soft matter</span></p>
          <h1 id="page-title">Quasi–2D <em>hidden flow,</em><span>revealed.</span></h1>
        </div>
        <div class="intro-aside">
          <p class="intro-copy">A microscope for collective motion. Watch individual particles write an invisible field—and feel its pull in return.</p>
          <div class="species-key" aria-label="Species color legend">
            <span><i class="species-dot species-a" aria-hidden="true"></i>Species A <small>mint / cyan</small></span>
            <span><i class="species-dot species-b" aria-hidden="true"></i>Species B <small>coral</small></span>
          </div>
        </div>
      </section>

      <div class="workspace">
        <section class="visual-column" aria-label="Interactive simulation">
          <div id="canvas-wrap" class="canvas-wrap">
            <canvas id="gpu-canvas" width="1024" height="1024" role="img" aria-label="Square WebGPU simulation of mint and cyan species A particles and coral species B particles">
              Your browser needs WebGPU to display this particle simulation.
            </canvas>
            <div class="canvas-grid" aria-hidden="true"></div>
            <div class="canvas-vignette" aria-hidden="true"></div>

            <div class="canvas-topbar">
              <div class="canvas-mode glass-chip">
                <span class="live-dot" aria-hidden="true"></span>
                <span id="mode-kicker">Q2D / Compressible interface</span>
              </div>
              <div class="gpu-status-wrap glass-chip">
                <span class="status-label">Renderer</span>
                <span id="gpu-status" role="status" aria-live="polite">Initializing WebGPU</span>
              </div>
            </div>

            <div class="canvas-coordinate coordinate-top" aria-hidden="true">y / 1.0</div>
            <div class="canvas-coordinate coordinate-bottom" aria-hidden="true">x / 1.0</div>

            <div class="canvas-readout">
              <span id="field-readout-label" class="readout-label">The space between particles</span>
              <p id="mode-description">A quasi–2D system where hidden flow mediates every interaction.</p>
            </div>

            <div class="canvas-scale" aria-hidden="true"><span></span><small>0.2 σ</small></div>

            <div id="loading-screen" class="loading-screen" role="status" aria-live="polite" aria-label="Loading the WebGPU simulation">
              <div class="loader-orbit" aria-hidden="true"><span></span><span></span></div>
              <p class="loading-title">Preparing the system</p>
              <p class="loading-detail">Compiling pipelines · seeding particles</p>
            </div>

            <div id="toast" class="toast" role="status" aria-live="polite" aria-atomic="true"></div>
          </div>

          <section class="transport-panel glass-panel" aria-label="Simulation transport controls">
            <div class="transport-main">
              <button id="play-button" class="transport-button play-button" type="button" aria-label="Pause simulation" aria-pressed="true">
                <span class="play-glyph" aria-hidden="true">Ⅱ</span><span class="play-label">Pause</span>
              </button>
              <button id="step-button" class="transport-button" type="button" aria-label="Advance simulation by one step">
                <span aria-hidden="true">→|</span> Step
              </button>
              <button id="reset-button" class="transport-button" type="button" aria-label="Reset simulation">
                <span aria-hidden="true">↺</span> Reset
              </button>
              <button id="new-seed-button" class="transport-button" type="button" aria-label="Reset simulation with a new random seed">
                <span aria-hidden="true">✦</span> New seed
              </button>
            </div>
            <dl class="transport-metrics" aria-label="Live simulation metrics">
              <div><dt>Time</dt><dd><output id="time-value">0.000</output></dd></div>
              <div><dt>Particles</dt><dd><output id="particle-count">32,000</output></dd></div>
              <div><dt>Packing</dt><dd><output id="packing-value">—</output></dd></div>
              <div><dt>FPS</dt><dd><output id="fps-value">—</output></dd></div>
            </dl>
          </section>

          <section class="algorithm-strip glass-panel" aria-labelledby="algorithm-title">
            <div class="section-heading">
              <div>
                <p class="section-index">02 / Method</p>
                <h2 id="algorithm-title">One step, four passes</h2>
              </div>
              <p class="section-note">Algorithm 1 · reduced resolution</p>
            </div>
            <ol class="algorithm-list">
              <li>
                <button class="algorithm-button" type="button" data-algorithm="spread" aria-label="Algorithm step 1: Spread particles onto the mesh">
                  <span class="algorithm-number">01</span>
                  <span class="algorithm-name">Spread</span>
                  <span class="algorithm-description">Particles → mesh</span>
                </button>
              </li>
              <li>
                <button class="algorithm-button" type="button" data-algorithm="fft" aria-label="Algorithm step 2: Transform the mesh with FFT">
                  <span class="algorithm-number">02</span>
                  <span class="algorithm-name">FFT</span>
                  <span class="algorithm-description">Mesh → modes</span>
                </button>
              </li>
              <li>
                <button class="algorithm-button" type="button" data-algorithm="solve" aria-label="Algorithm step 3: Solve the flow response">
                  <span class="algorithm-number">03</span>
                  <span class="algorithm-name">Solve</span>
                  <span class="algorithm-description">Apply response</span>
                </button>
              </li>
              <li>
                <button class="algorithm-button" type="button" data-algorithm="gather" aria-label="Algorithm step 4: Gather flow values at particles">
                  <span class="algorithm-number">04</span>
                  <span class="algorithm-name">Gather</span>
                  <span class="algorithm-description">Mesh → particles</span>
                </button>
              </li>
            </ol>
          </section>
        </section>

        <aside class="sidebar" aria-label="Model controls and live diagnostics">
          <section class="panel control-panel" aria-labelledby="controls-title">
            <div class="panel-heading">
              <div>
                <p class="section-index">Control room</p>
                <h2 id="controls-title">Model parameters</h2>
              </div>
              <span class="panel-number" aria-hidden="true">01</span>
            </div>

            <fieldset class="control-group">
              <legend>Mode</legend>
              <div class="segmented-control">
                <button class="is-active" type="button" data-mode="q2d" aria-pressed="true"><span>Q2D</span><small>Quasi–2D</small></button>
                <button type="button" data-mode="t2d" aria-pressed="false"><span>T2D</span><small>True 2D</small></button>
                <button type="button" data-mode="free" aria-pressed="false"><span>Free</span><small>Unbound</small></button>
              </div>
            </fieldset>

            <fieldset class="control-group">
              <legend>Visible field</legend>
              <div class="field-grid">
                <button class="field-button is-active" type="button" data-field="species" aria-pressed="true"><i class="field-icon field-species" aria-hidden="true"></i>Species</button>
                <button class="field-button" type="button" data-field="density" aria-pressed="false"><i class="field-icon field-density" aria-hidden="true"></i>Density</button>
                <button class="field-button" type="button" data-field="velocity" aria-pressed="false"><i class="field-icon field-velocity" aria-hidden="true"></i>Velocity</button>
                <button class="field-button" type="button" data-field="divergence" aria-pressed="false"><i class="field-icon field-divergence" aria-hidden="true"></i>Divergence</button>
              </div>
            </fieldset>

            <fieldset class="control-group">
              <legend>Initial condition</legend>
              <div class="preset-row" role="group" aria-label="Simulation presets">
                <button class="is-active" type="button" data-preset="mixing" aria-pressed="true">Mixing</button>
                <button type="button" data-preset="density" aria-pressed="false">Density</button>
                <button type="button" data-preset="uniform" aria-pressed="false">Uniform</button>
              </div>
            </fieldset>

            <div class="slider-stack">
              <div class="slider-control">
                <div class="slider-label"><label for="temperature-slider">Temperature</label><output id="temperature-value" for="temperature-slider">1.00</output></div>
                <input id="temperature-slider" type="range" min="0" max="2" step="0.05" value="1" aria-describedby="temperature-range" />
                <div id="temperature-range" class="range-labels" aria-hidden="true"><span>0</span><span>2</span></div>
              </div>
              <div class="slider-control">
                <div class="slider-label"><label for="particles-slider">Particles (log)</label><output id="particles-value" for="particles-slider">32,000</output></div>
                <input id="particles-slider" type="range" min="0" max="${PARTICLE_SLIDER_STEPS}" step="1" value="${particleCountToSlider(32000)}" aria-valuetext="32,000 particles" aria-describedby="particles-range" />
                <div id="particles-range" class="range-labels" aria-hidden="true"><span>512</span><span>1M</span></div>
              </div>
              <div class="slider-control">
                <div class="slider-label"><label for="speed-slider">Playback speed</label><output id="speed-value" for="speed-slider">1.00×</output></div>
                <input id="speed-slider" type="range" min="0.25" max="4" step="0.25" value="1" aria-describedby="speed-range" />
                <div id="speed-range" class="range-labels" aria-hidden="true"><span>0.25×</span><span>4×</span></div>
              </div>
            </div>

            <div class="toggle-stack">
              <label class="toggle-row" for="trails-toggle">
                <span class="toggle-copy"><span>Particle trails</span><small>Trace recent trajectories</small></span>
                <input id="trails-toggle" type="checkbox" />
                <span class="toggle-track" aria-hidden="true"><span></span></span>
              </label>
              <label class="toggle-row" for="flow-toggle">
                <span class="toggle-copy"><span>Flow field</span><small>Reveal the hidden velocity field</small></span>
                <input id="flow-toggle" type="checkbox" />
                <span class="toggle-track" aria-hidden="true"><span></span></span>
              </label>
            </div>
          </section>

          <section class="panel diagnostics-panel" aria-labelledby="diagnostics-title">
            <div class="panel-heading">
              <div>
                <p class="section-index">Live diagnostics</p>
                <h2 id="diagnostics-title">Response &amp; dispersion</h2>
              </div>
              <span class="live-badge"><i aria-hidden="true"></i>Live</span>
            </div>

            <figure class="chart-card">
              <figcaption>
                <div><span class="chart-kicker">Linear response</span><h3>Collective diffusion</h3></div>
                <span class="chart-legend"><i aria-hidden="true"></i>χ(k)</span>
              </figcaption>
              <div class="chart-wrap"><canvas id="response-chart" width="640" height="260" role="img" aria-label="Line chart of linear response mode amplitude across wave numbers"></canvas></div>
              <div class="chart-axis" aria-hidden="true"><span>0.03</span><span>Wave number k a</span><span>3</span></div>
            </figure>

            <figure class="chart-card">
              <figcaption>
                <div><span class="chart-kicker">Mean squared displacement</span><h3>MSD(t)</h3></div>
                <output id="msd-value" aria-label="Current mean squared displacement">0.000</output>
              </figcaption>
              <div class="chart-wrap"><canvas id="msd-chart" width="640" height="260" role="img" aria-label="Line chart of mean squared displacement over time"></canvas></div>
              <div class="chart-axis" aria-hidden="true"><span>0</span><span>Time t</span><span>→</span></div>
            </figure>

            <p class="diagnostics-note"><span>Note</span> Charts show qualitative trends, not quantitative validation.</p>
          </section>

          <footer class="sidebar-footer"><span>WebGPU</span><span>Reduced-resolution port</span></footer>
        </aside>
      </div>
    </main>

    <footer class="site-footer">
      <span>A visual essay in statistical mechanics.</span>
      <span class="footer-signoff"><i class="species-dot species-a" aria-hidden="true"></i><i class="species-dot species-b" aria-hidden="true"></i>Order emerges between the particles.</span>
      <span class="mono">QUASI–2D © <span aria-hidden="true">∞</span></span>
    </footer>
  </div>

  <dialog id="about-dialog" class="about-dialog" aria-labelledby="about-title" aria-describedby="about-description">
    <div class="dialog-inner">
      <div class="dialog-topline">
        <p class="eyebrow">About this study</p>
        <button id="about-close" class="dialog-close" type="button" aria-label="Close about dialog"><span aria-hidden="true">×</span></button>
      </div>
      <span class="dialog-index" aria-hidden="true">01</span>
      <h2 id="about-title">A qualitative window into <em>hidden flow.</em></h2>
      <div id="about-description" class="dialog-copy">
        <p>This is a <strong>reduced-resolution qualitative WebGPU port</strong> of Algorithm 1 from <a href="https://arxiv.org/abs/1802.07356" target="_blank" rel="noreferrer">arXiv:1802.07356</a>.</p>
        <p>It is designed to make the coupling between particles and an emergent flow field visible. It is <strong>not a quantitative validation</strong> of the paper’s methods or results.</p>
      </div>
      <dl class="dialog-facts">
        <div><dt>Rendering</dt><dd>WebGPU</dd></div>
        <div><dt>Reference</dt><dd>Algorithm 1</dd></div>
        <div><dt>Purpose</dt><dd>Visual exploration</dd></div>
      </dl>
    </div>
  </dialog>
`;
