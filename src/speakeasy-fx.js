const REDUCED_MOTION = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const HERO_SCENARIOS = [
  {
    id: 'modal-trap',
    label: 'Modal Overlay',
    axis: 'HTML + CSS + JS',
    status: 'FAIL -> 1-MINIMAL',
    summary: 'Dialog opens under click dispatch and pins aria-hidden state.',
    steps: [
      { tag: 'CAPTURE', tone: 'blue', text: 'Ingest faultline.capture.v1 bundle (HTML 14 units, CSS 8 rules, JS 6 statements)' },
      { tag: 'ORACLE', tone: 'ember', text: 'Assert dom_attribute #modal[data-open] == "true" after click #open' },
      { tag: 'PRUNE', tone: 'moss', text: 'Drop sidebar banner, telemetry script, and unrelated typography rules' },
      { tag: 'VERIFY', tone: 'sap', text: 'Confirm FAIL reproduces deterministically inside CSP-contained iframe' }
    ],
    casePayload: {
      html: '<main><section class="hero-copy"><h2>Irrelevant debug noise</h2><p>Marketing banner text</p></section><button id="open">Open Modal</button><div id="modal" data-open="false" hidden>Checkout locked</div></main>',
      css: '.hero-copy { color: #9ca3af; font-size: 14px; } #modal[data-open="true"] { display: block; border: 1px solid #c83228; }',
      js: "const unrelated = 'banner'; console.debug(unrelated); document.querySelector('#open').addEventListener('click', () => { const m = document.querySelector('#modal'); m.setAttribute('data-open', 'true'); m.hidden = false; });",
      oracle: { kind: 'dom_attribute', selector: '#modal', property: 'data-open', equals: 'true', action: { kind: 'click', selector: '#open' }, delayMs: 0 }
    }
  },
  {
    id: 'form-guard',
    label: 'Form Validation',
    axis: 'HTML + JS',
    status: 'FAIL -> PINNED',
    summary: 'Submit guard stalls on sequence dispatch across two controls.',
    steps: [
      { tag: 'SEQUENCE', tone: 'blue', text: 'Replay step[0] set_value #email -> step[1] click #submit (delay 0ms)' },
      { tag: 'AST', tone: 'ember', text: 'Parse JS statements via pinned Acorn 8.18.0 without heuristic regex cutting' },
      { tag: 'PROBE', tone: 'vermilion', text: 'Isolate validation listener; sibling helper function removed cleanly' },
      { tag: 'LOCK', tone: 'sap', text: 'Record revision transition rN -> rN+1 with cryptographic provenance digest' }
    ],
    casePayload: {
      html: '<form id="intake"><aside class="noise">Unused legal footnote</aside><label for="email">Work Email</label><input id="email" type="email" /><button id="submit" type="button" aria-disabled="true">Continue</button></form>',
      css: '.noise { opacity: 0.4; } #submit[aria-disabled="true"] { cursor: not-allowed; }',
      js: "const footerVersion = 42; document.querySelector('#email').addEventListener('input', (e) => { if (!e.target.value.includes('+')) document.querySelector('#submit').setAttribute('aria-disabled', 'true'); });",
      oracle: { kind: 'dom_attribute', selector: '#submit', property: 'aria-disabled', equals: 'true', action: { kind: 'sequence', steps: [{ kind: 'set_value', selector: '#email', value: 'eng@faultline.dev' }, { kind: 'click', selector: '#submit' }] }, delayMs: 0 }
    }
  },
  {
    id: 'style-clip',
    label: 'Style Cascade',
    axis: 'CSS + HTML',
    status: 'FAIL -> CONTAINED',
    summary: 'Specificity override hides drawer surface under computed style oracle.',
    steps: [
      { tag: 'STYLE', tone: 'blue', text: 'Tokenize stylesheet rules and declarations per CSS axis unit boundary' },
      { tag: 'ORACLE', tone: 'ember', text: 'Query getComputedStyle(#drawer).visibility === "hidden"' },
      { tag: 'MINIMIZE', tone: 'moss', text: 'Strip unused grid utilities and print media queries cleanly' },
      { tag: 'EXPORT', tone: 'sap', text: 'Emit standalone HTML reproducer enforcing strict CSP meta containment' }
    ],
    casePayload: {
      html: '<section class="shell"><div class="spacer">Unused layout wrapper</div><aside id="drawer" class="panel is-masked">Audit Drawer</aside></section>',
      css: '.spacer { padding: 48px; } .panel { padding: 16px; color: #fafafa; } .is-masked { visibility: hidden; }',
      js: 'window.__layoutReady = true;',
      oracle: { kind: 'computed_style', selector: '#drawer', property: 'visibility', equals: 'hidden', action: { kind: 'none' }, delayMs: 0 }
    }
  },
  {
    id: 'async-error',
    label: 'Runtime Fault',
    axis: 'JS + ORACLE',
    status: 'FAIL -> ISOLATED',
    summary: 'Unhandled asynchronous exception captured directly against runtime oracle.',
    steps: [
      { tag: 'SANDBOX', tone: 'vermilion', text: 'Block network/beacon egress via CSP connect-src none; isolate pageerror' },
      { tag: 'ORACLE', tone: 'blue', text: 'Observe runtime_error matching uncaught trigger click -> throw ReferenceError' },
      { tag: 'DELTA', tone: 'ember', text: 'Hierarchical Acorn statement pruning preserves throwing branch only' },
      { tag: 'EVIDENCE', tone: 'moss', text: 'Append canonical ledger proof with frontier witnesses to evidence trace' }
    ],
    casePayload: {
      html: '<main><header>Extra chrome</header><button id="trigger">Run Audit</button><p>Secondary copy</p></main>',
      css: 'header { border-bottom: 1px solid #333; } button { padding: 8px 16px; }',
      js: "const noop = () => 1; document.querySelector('#trigger').addEventListener('click', () => { throw new Error('FAULTLINE_SYNC_INVARIANT'); });",
      oracle: { kind: 'runtime_error', selector: '', property: '', equals: 'FAULTLINE_SYNC_INVARIANT', action: { kind: 'click', selector: '#trigger' }, delayMs: 0 }
    }
  }
];

function initAsciiWaves() {
  const fields = document.querySelectorAll('[data-ascii-field]');
  if (!fields.length) return;

  const glyphRamp = '   ..--::xv=+*#';
  const rows = 9;
  const cols = 64;

  const renderFrame = (el, t, phaseOffset) => {
    const mode = el.dataset.asciiField || 'diagonal';
    const lines = [];
    for (let y = 0; y < rows; y++) {
      let line = '';
      for (let x = 0; x < cols; x++) {
        const nx = x / cols;
        const ny = y / rows;
        let val = 0;
        if (mode === 'diagonal') {
          val = Math.sin((nx * 5.2 - ny * 3.4) + t * 0.9 + phaseOffset) * 0.5 + 0.5;
        } else if (mode === 'compliance') {
          val = Math.sin(nx * 6.4 + Math.cos(ny * 4.2 + t * 0.65) + phaseOffset) * 0.5 + 0.5;
        } else {
          val = Math.cos((nx * 4.5 + ny * 2.5) - t * 0.8 + phaseOffset) * 0.5 + 0.5;
        }
        const ridge = Math.pow(val, 2.2);
        const idx = Math.min(glyphRamp.length - 1, Math.floor(ridge * glyphRamp.length));
        line += glyphRamp[idx];
      }
      lines.push(line);
    }
    el.textContent = lines.join('\n');
  };

  let time = 0;
  const visibleMap = new WeakMap();
  const observer = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) visibleMap.set(entry.target, entry.isIntersecting);
      }, { rootMargin: '160px' })
    : null;

  fields.forEach((el, index) => {
    visibleMap.set(el, true);
    if (observer) observer.observe(el);
    renderFrame(el, 0.4, index * 1.3);
  });

  if (REDUCED_MOTION) return;

  let lastTick = 0;
  const step = (now) => {
    if (now - lastTick >= 90) {
      lastTick = now;
      time += 0.14;
      fields.forEach((el, index) => {
        if (visibleMap.get(el) !== false) {
          renderFrame(el, time, index * 1.3);
        }
      });
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function initHeroSimulator() {
  const root = document.getElementById('hero-simulator');
  if (!root) return;

  const tabs = [...root.querySelectorAll('[data-sim-tab]')];
  const axisEl = root.querySelector('[data-sim-axis]');
  const statusEl = root.querySelector('[data-sim-status]');
  const summaryEl = root.querySelector('[data-sim-summary]');
  const stepsEl = root.querySelector('[data-sim-steps]');
  const loadBtn = root.querySelector('[data-sim-load]');
  const feedbackEl = root.querySelector('[data-sim-feedback]');

  let activeIndex = 0;
  let paused = false;
  let timerId = null;

  const renderScenario = (index) => {
    activeIndex = ((index % HERO_SCENARIOS.length) + HERO_SCENARIOS.length) % HERO_SCENARIOS.length;
    const scenario = HERO_SCENARIOS[activeIndex];
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-pressed', i === activeIndex ? 'true' : 'false');
    });
    if (axisEl) axisEl.textContent = scenario.axis;
    if (statusEl) statusEl.textContent = scenario.status;
    if (summaryEl) summaryEl.textContent = scenario.summary;
    if (stepsEl) {
      stepsEl.innerHTML = '';
      scenario.steps.forEach((st, stepIdx) => {
        const row = document.createElement('li');
        row.className = 'sim-step ai-ui-step';
        row.style.setProperty('--step', String(stepIdx));
        const tag = document.createElement('span');
        tag.className = `sim-tag sim-tag--${st.tone}`;
        tag.textContent = st.tag;
        const text = document.createElement('span');
        text.className = 'sim-step-text';
        text.textContent = st.text;
        row.append(tag, text);
        stepsEl.append(row);
      });
    }
    if (feedbackEl) feedbackEl.textContent = '';
  };

  const schedule = () => {
    if (timerId) clearInterval(timerId);
    if (REDUCED_MOTION || paused) return;
    timerId = setInterval(() => renderScenario(activeIndex + 1), 5200);
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      paused = true;
      renderScenario(index);
      schedule();
    });
  });

  if (loadBtn) {
    loadBtn.addEventListener('click', async () => {
      const scenario = HERO_SCENARIOS[activeIndex];
      if (!window.faultline?.loadCase) return;
      try {
        const current = window.faultline.inspect();
        await window.faultline.loadCase({
          expectedRevision: current.revision,
          case: scenario.casePayload
        });
        if (feedbackEl) {
          feedbackEl.textContent = `Loaded "${scenario.label}" into live workbench at next revision.`;
        }
        const target = document.getElementById('case-workspace');
        if (target) target.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
      } catch (err) {
        if (feedbackEl) feedbackEl.textContent = String(err?.message || err);
      }
    });
  }

  renderScenario(0);
  schedule();
}

function initSolutionPanels() {
  const container = document.getElementById('solution-panels');
  if (!container) return;

  const buttons = [...container.querySelectorAll('[data-solution-index]')];
  const stageTitle = container.querySelector('[data-stage-title]');
  const stageSub = container.querySelector('[data-stage-subtitle]');
  const stageVisual = container.querySelector('[data-stage-visual]');
  const stagePoints = container.querySelector('[data-stage-points]');

  const STAGES = [
    {
      name: 'Deterministic Capture',
      subtitle: 'faultline.capture.v1',
      visual: [
        '$ npx faultline validate capture.json',
        '{',
        '  "schema": "faultline.capture.v1",',
        '  "sourceBytes": { "html": 214, "css": 68, "js": 119 },',
        '  "externalDependencies": [],',
        '  "ok": true',
        '}'
      ],
      points: [
        'Validates exact HTML, CSS, JS byte limits (1 MiB/axis, 4 MiB bundle)',
        'Rejects uncontained remote scripts before browser execution',
        'Preserves source whitespace and oracle semantics verbatim'
      ]
    },
    {
      name: 'Containment Sandbox',
      subtitle: 'allow-scripts + strict CSP',
      visual: [
        '<iframe id="preview" sandbox="allow-scripts"',
        '  csp="default-src \'none\';',
        '       script-src \'unsafe-inline\';',
        '       style-src \'unsafe-inline\';',
        '       connect-src \'none\';',
        '       worker-src \'none\'; object-src \'none\'">',
        '=> UNSAFE_NETWORK exits with UNRESOLVED, never FAIL'
      ],
      points: [
        'Serialized single-flight runner prevents cross-trial contamination',
        'Blocks dynamic fetch, XMLHttpRequest, WebSocket, and Beacon escapes',
        'Emits machine-readable UNSAFE_NETWORK directive evidence'
      ]
    },
    {
      name: 'Hierarchical Delta Engine',
      subtitle: 'DOM + CSS + Acorn 8.18.0',
      visual: [
        'FRONTIER [HTML]:  14 units -> prune noise wrapper -> FAIL',
        'FRONTIER [CSS]:    8 rules -> drop hero banner CSS -> FAIL',
        'FRONTIER [JS AST]: 6 stmts -> strip debug helpers  -> FAIL',
        '-----------------------------------------------------------',
        'STATUS: 1-minimal relative to tested frontier (0 heuristic guessing)'
      ],
      points: [
        'Honors ancestor-to-descendant structural ordering before statement stripping',
        'Protects pinned unit chains automatically across reduction loops',
        'Computes non-mutating single-unit suspicion probes before committing'
      ]
    },
    {
      name: 'Proof-Grade Reproducer',
      subtitle: 'Export & Revision Lineage',
      visual: [
        'REVISION LINEAGE: r1 (seed) -> r2 (oracle) -> r3 (html) -> r4 (js)',
        'EXPORT TARGETS:   standalone .html + faultline.case.v1 JSON',
        'CSP BOUNDARY:     escaped closing script/style sequences quarantined',
        'REPRODUCIBILITY:  same status (FAIL) verified before emission'
      ],
      points: [
        'Optimistic concurrency guard rejects every stale expectedRevision mutation',
        'Persists revision history locally so prior states restore cleanly',
        'Exports minimal offline HTML reproducer plus WebMCP audit trace'
      ]
    }
  ];

  let currentIndex = 0;
  let cycleSeed = 0;
  let timer = null;

  const activate = (index) => {
    currentIndex = ((index % STAGES.length) + STAGES.length) % STAGES.length;
    cycleSeed += 1;
    const stage = STAGES[currentIndex];

    buttons.forEach((btn, idx) => {
      const isSelected = idx === currentIndex;
      btn.setAttribute('aria-current', isSelected ? 'true' : 'false');
      const existingBar = btn.querySelector('.ai-row-timer');
      if (existingBar) existingBar.remove();
      if (isSelected) {
        const bar = document.createElement('span');
        bar.setAttribute('aria-hidden', 'true');
        bar.className = 'ai-row-timer';
        bar.dataset.seed = String(cycleSeed);
        btn.appendChild(bar);
      }
    });

    if (stageTitle) stageTitle.textContent = stage.name;
    if (stageSub) stageSub.textContent = stage.subtitle;
    if (stageVisual) {
      stageVisual.textContent = stage.visual.join('\n');
      stageVisual.classList.remove('ai-fade');
      void stageVisual.offsetWidth;
      stageVisual.classList.add('ai-fade');
    }
    if (stagePoints) {
      stagePoints.innerHTML = '';
      stage.points.forEach((pt) => {
        const dd = document.createElement('dd');
        dd.textContent = pt;
        stagePoints.appendChild(dd);
      });
    }
  };

  const restartTimer = () => {
    if (timer) clearInterval(timer);
    if (REDUCED_MOTION) return;
    timer = setInterval(() => activate(currentIndex + 1), 5000);
  };

  buttons.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      activate(idx);
      restartTimer();
    });
  });

  activate(0);
  restartTimer();
}

function initHeaderAndFooterControls() {
  const agentToggle = document.getElementById('footer-agent-toggle');
  if (agentToggle) {
    agentToggle.addEventListener('click', () => {
      const details = document.getElementById('integration-workspace');
      if (details) {
        details.open = true;
        details.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
      }
    });
  }

  const themeRadios = [...document.querySelectorAll('[data-theme-choice]')];
  const root = document.documentElement;
  const applyTheme = (mode) => {
    root.dataset.themeMode = mode;
    if (mode === 'light') {
      root.classList.remove('dark');
    } else if (mode === 'dark') {
      root.classList.add('dark');
    } else {
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      root.classList.toggle('dark', prefersDark !== false);
    }
    themeRadios.forEach((el) => {
      el.setAttribute('aria-pressed', el.dataset.themeChoice === mode ? 'true' : 'false');
    });
  };

  themeRadios.forEach((el) => {
    el.addEventListener('click', () => applyTheme(el.dataset.themeChoice || 'dark'));
  });
}

function initRevealFallback() {
  const items = [...document.querySelectorAll('.ai-reveal')];
  if (!items.length || REDUCED_MOTION || typeof IntersectionObserver === 'undefined') {
    items.forEach((el) => el.classList.add('is-visible'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.08 });
  items.forEach((el) => io.observe(el));
}

function initHeadlineGlow() {
  if (REDUCED_MOTION || !window.matchMedia?.('(min-width: 1024px)').matches) return;
  const headings = [...document.querySelectorAll('[data-magic-heading]')];
  headings.forEach((el) => {
    el.addEventListener('mousemove', (event) => {
      const rect = el.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 100;
      el.style.setProperty('--mx', `${x.toFixed(1)}%`);
      el.style.setProperty('--my', `${y.toFixed(1)}%`);
    });
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    initAsciiWaves();
    initHeroSimulator();
    initSolutionPanels();
    initHeaderAndFooterControls();
    initRevealFallback();
    initHeadlineGlow();
  }, { once: true });
} else {
  initAsciiWaves();
  initHeroSimulator();
  initSolutionPanels();
  initHeaderAndFooterControls();
  initRevealFallback();
  initHeadlineGlow();
}
