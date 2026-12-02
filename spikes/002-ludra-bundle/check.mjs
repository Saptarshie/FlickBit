import { validateScene } from '@ludra/core';
import { scene } from './scene.mjs';
const r = validateScene(scene);
const errs = (r.diagnostics ?? []).filter(d => d.severity === 'error');
const warns = (r.diagnostics ?? []).filter(d => d.severity === 'warning');
console.log('ok=', r.ok, 'errors=', errs.length, 'warnings=', warns.length);
for (const d of [...errs, ...warns].slice(0, 6)) console.log(' -', d.severity, d.path, d.message, '| fix:', (d.fix ?? '').slice(0, 90));
