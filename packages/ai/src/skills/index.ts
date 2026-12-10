import type { Trace } from '../trace';

export type SkillId =
  | 'playloop-core'
  | 'egm-architect'
  | 'egm-goldfish-audit'
  | 'canvas-2d-perf'
  | 'mobile-multitouch-hud'
  | 'phaser4-runtime'
  | 'babylon-3d-runtime'
  | 'ludra-engine'
  | 'webaudio-synth';

const SKILLS: Record<SkillId, string> = {
  'playloop-core': `[SKILL: playloop-core]
- Output assembles into ONE self-contained HTML file served in a sandboxed iframe (390x844 portrait default).
- ZERO fetch, XHR, WebSocket, localStorage/sessionStorage/indexedDB, external URLs, alert, window.open.
- Call PlayLoop.ready() on first rendered frame; PlayLoop.submitScore(n) whenever score changes; PlayLoop.gameOver({ score }) on defeat/win.
- Include a clear MENU/title state ("TAP TO START" + how-to line + bestScore), live score HUD, and an in-canvas GAME_OVER overlay with final score, bestScore ("NEW BEST"), and restart without page reload.
- index.html is ONLY the HTML/CSS shell (<canvas>); never put executable <script> tags or duplicate game code inside index.html.
- Keep ALL HUD text, score, timers, and touch controls strictly inside PlayLoop.safeArea ({ top, right, bottom, left? }).
- Deterministic PRNG via PlayLoop.rng() when available; support pause/resume/restart cleanly via PlayLoop.onPause / onResume / onRestart.`,

  'egm-architect': `[SKILL: egm-architect]
- Decompose complex briefs into concrete numbered requirements R1..Rn inside .agent/checklist.json with exact target modules.
- Preserve every explicit rule, numeric target, mode toggle, AI state, win/lose rule, and HUD coordinate from the creator brief.
- Specify shared constants (CFG) in src/config.js, state machine contracts in .agent/spec.md, and exact property-vs-method interfaces in types/contracts.d.ts BEFORE coding subsystems.`,

  'egm-goldfish-audit': `[SKILL: egm-goldfish-audit]
- Zero-context adversarial audit: compare code/screenshots/spec STRICTLY against the creator brief and .agent/checklist.json.
- Cite concrete files, symbols, or coordinates for every defect. Distinguish true critical blockers (broken win/lose, unreachable controls, missing core mechanic, unhandled throws) from polish.
- Shared runtimes (phaser4, babylon, ludra): PlayLoop injects <script src="/r/..."> and the PlayLoop shim at serve time; stored HTML has only pl-manifest ("runtime": ...) and game code. NEVER flag missing Phaser/Babylon script tags or recommend external CDN URLs.
- Remember smoke.fps runs on headless CPU SwiftShader: >= 30 fps (2D) / >= 15 fps (3D) passes hardware 60 fps targets — NEVER fail solely for SwiftShader FPS below 60 when smoke.pass is true.`,

  'canvas-2d-perf': `[SKILL: canvas-2d-perf]
- Pre-render static backgrounds, radial glows, and tiled maps into offscreen canvases (cache once, drawImage per frame).
- NEVER call createRadialGradient/createLinearGradient or allocate rgba strings with .toFixed() inside per-frame loops; pre-build palette buckets instead.
- Pool particles/projectiles (~150 cap); clamp dt = Math.min(rawDt, 0.05); cap devicePixelRatio at 2; guard every radius/coord with finite >= 0 checks.`,

  'mobile-multitouch-hud': `[SKILL: mobile-multitouch-hud]
- Support single-thumb gestures AND simultaneous two-thumb controls (left virtual joystick + right action/ability pads) via dynamic pointerId tracking + touch fallback.
- Never hardcode pointerId === 1 or assume e.isPrimary on secondary ability pads; use setPointerCapture where helpful and release stale pointers on pointercancel/blur.
- Minimum 48x48 CSS px touch hit targets with visible press states; hit-test smaller secondary buttons before large primary buttons so pads never overlap fatally.`,

  'phaser4-runtime': `[SKILL: phaser4-runtime]
- Phaser global is loaded externally via /r/phaser4@4.2.1; keep Phaser external (never import 'phaser' from npm inside VFS).
- Use ES classes extending Phaser.Scene (never plain { create, update } literals); scale canvas cleanly with Phaser.Scale.RESIZE or FIT inside safeArea.`,

  'babylon-3d-runtime': `[SKILL: babylon-3d-runtime]
- BABYLON global is loaded externally via /r/babylon@9.36.0; load .glb models via PlayLoop.loadModel(scene, "<file>").
- Keep SwiftShader 3D performance in mind: low poly counts, baked/simple lights, avoid heavy post-processing; >= 15 fps in headless smoke is healthy.`,

  'ludra-engine': `[SKILL: ludra-engine]
- Ludra builds author manifest.json, scene.json, and scripts/*.js compiled deterministically via buildLudraArtifact.
- Collectibles/goals require body { type: "static", sensor: true }; script components must match scripts/<name>.js object expressions ({ update(...) {} }).`,

  'webaudio-synth': `[SKILL: webaudio-synth]
- Create or unlock a single AudioContext on first user gesture; respect muted state and PlayLoop.onPause/onResume suspend/resume.
- Pre-allocate noise/impulse buffers outside the frame loop and guard gain ramps to prevent clipping.`,
};

export function selectSkills(opts: {
  runtime?: string;
  controls?: string;
  stage?: 'architect' | 'coder' | 'goldfish';
  hasAudio?: boolean;
}): SkillId[] {
  const ids = new Set<SkillId>(['playloop-core']);
  if (opts.stage === 'architect') ids.add('egm-architect');
  if (opts.stage === 'goldfish') ids.add('egm-goldfish-audit');

  const rt = opts.runtime ?? 'micro';
  if (rt === 'phaser4') ids.add('phaser4-runtime');
  else if (rt === 'babylon') ids.add('babylon-3d-runtime');
  else if (rt === 'ludra') ids.add('ludra-engine');
  else ids.add('canvas-2d-perf');

  if (opts.stage === 'coder' || !opts.stage) {
    if (rt === 'phaser4') ids.add('canvas-2d-perf');
    if (!opts.controls || /joystick|button|mixed|touch|drag|swipe/i.test(opts.controls)) {
      ids.add('mobile-multitouch-hud');
    }
    if (opts.hasAudio !== false) ids.add('webaudio-synth');
  }

  return [...ids];
}

export function renderSkills(ids: SkillId[], stage: string, trace?: Trace): string {
  const rendered = ids.map((id) => SKILLS[id]).filter(Boolean).join('\n\n');
  trace?.skillLoaded({ stage, skills: ids, chars: rendered.length });
  return rendered;
}
