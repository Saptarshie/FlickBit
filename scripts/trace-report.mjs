#!/usr/bin/env node
/**
 * Read a build trace.
 *
 *   node scripts/trace-report.mjs                 (newest trace)
 *   node scripts/trace-report.mjs .traces/x.jsonl
 *
 * Prints what the build cost and where it went: one line per stage and gate, one line per
 * model call with latency and tokens, and a total. `--json` prints the raw events instead.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const dir = process.env.TRACES_DIR ?? path.join(process.cwd(), '.traces');

function newestTrace() {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, m: statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  if (files.length === 0) throw new Error(`no traces in ${dir} — run a build first`);
  return path.join(dir, files[0].f);
}

const arg = process.argv.find((a) => a.endsWith('.jsonl'));
const file = arg ? path.resolve(arg) : newestTrace();
const raw = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
const events = raw.map((line) => JSON.parse(line));

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(events, null, 2));
  process.exit(0);
}

const t = (ms) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
const total = events.at(-1)?.elapsedMs ?? 0;
const llm = events.filter((e) => e.type === 'llm');

console.log(`trace    ${path.basename(file)}`);
console.log(`events   ${events.length}   duration ${t(total)}   model calls ${llm.length}`);
const ok = llm.filter((e) => e.ok).length;
const tin = llm.reduce((n, e) => n + (e.tokensIn ?? 0), 0);
const tout = llm.reduce((n, e) => n + (e.tokensOut ?? 0), 0);
console.log(`llm      ${ok}/${llm.length} ok   tokens ${tin} in / ${tout} out`);
console.log('');

for (const e of events) {
  if (e.type === 'llm') {
    const status = e.ok ? 'ok  ' : 'FAIL';
    const tokens = e.tokensIn === undefined ? '' : ` ${e.tokensIn}→${e.tokensOut}`;
    console.log(
      `  ${String(e.elapsedMs).padStart(7)}  ${status}  ${String(e.stage).padEnd(12)} ${String(e.model ?? '').padEnd(26)} ${t(e.latencyMs ?? 0).padStart(7)}${tokens}`,
    );
    if (!e.ok) console.log(`           ${String(e.error).slice(0, 200)}`);
    continue;
  }
  if (e.type === 'gate') {
    const verdict = e.ok === false ? 'FAIL' : e.ok === true ? 'pass' : '-';
    const detail =
      e.name === 'playtest'
        ? `defects=${(e.defects ?? []).length} swipe=${e.swipeMoved} multi=${JSON.stringify(e.multiTouch)}`
        : e.name === 'review'
          ? `${e.verdict}: ${String(e.summary ?? '').slice(0, 80)}`
          : e.name === 'validate'
            ? `errors=${(e.errors ?? []).length} bytes=${e.bytes ?? '?'}`
            : e.name === 'smoke'
              ? `fps=${e.fps} blank=${e.blankScreen}`
              : '';
    console.log(`  ${String(e.elapsedMs).padStart(7)}  ${verdict === 'FAIL' ? 'FAIL' : '    '}  gate:${String(e.name).padEnd(9)} ${detail}`);
    continue;
  }
  const summary = ['start', 'plan', 'design', 'done', 'error', 'trace_end'].includes(e.type)
    ? Object.entries(e)
        .filter(([k]) => !['at', 'type', 'elapsedMs'].includes(k))
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : String(v).slice(0, 60)}`)
        .join(' ')
    : '';
  console.log(`  ${String(e.elapsedMs).padStart(7)}  --  ${String(e.type).padEnd(12)} ${summary}`);
}
