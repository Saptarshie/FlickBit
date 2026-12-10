#!/usr/bin/env node
/**
 * Read a build trace (supports Trace v1 and dense Trace v2 JSONL).
 *
 *   node scripts/trace-report.mjs                 (newest trace)
 *   node scripts/trace-report.mjs .traces/x.jsonl
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const candidateDirs = [
  process.env.TRACES_DIR,
  path.join(process.cwd(), '.traces'),
  path.join(process.cwd(), 'apps', 'web', '.traces'),
].filter(Boolean);

const dir = candidateDirs.find((d) => existsSync(d) && readdirSync(d).some((f) => f.endsWith('.jsonl'))) ?? candidateDirs[0];

function newestTrace() {
  if (!dir || !existsSync(dir)) throw new Error(`no trace directory found (${candidateDirs.join(', ')})`);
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
const tools = events.filter((e) => e.type === 'tool_result');
const summaryEvent = [...events].reverse().find((e) => e.type === 'trace_summary');

console.log(`trace    ${file}`);
console.log(`events   ${events.length}   duration ${t(total)}   llm calls ${llm.length}   tool calls ${tools.length}`);
const ok = llm.filter((e) => e.ok).length;
const tin = llm.reduce((n, e) => n + (e.tokensIn ?? 0), 0);
const tout = llm.reduce((n, e) => n + (e.tokensOut ?? 0), 0);
console.log(`llm      ${ok}/${llm.length} ok   tokens ${tin} in / ${tout} out`);
if (summaryEvent) {
  console.log(`summary  outcome=${summaryEvent.outcome} stage=${summaryEvent.finalStage} failure=${summaryEvent.failureCategory ?? 'none'} lspErrors=${summaryEvent.lspErrorsObserved ?? 0} compactions=${summaryEvent.compactionCount ?? 0}`);
}
console.log('');

for (const e of events) {
  if (e.type === 'llm') {
    const status = e.ok ? 'ok  ' : 'FAIL';
    const role = e.role ? `[${e.role}] ` : '';
    const tokens = e.tokensIn === undefined ? '' : ` ${e.tokensIn}→${e.tokensOut}`;
    const ttft = e.ttftMs !== undefined ? ` ttft=${t(e.ttftMs)}` : '';
    const tc = e.toolCallsCount ? ` tools=${e.toolCallsCount}` : '';
    console.log(
      `  ${String(e.elapsedMs).padStart(7)}  ${status}  ${role}${String(e.stage).padEnd(12)} ${String(e.model ?? '').padEnd(26)} ${t(e.latencyMs ?? 0).padStart(7)}${ttft}${tokens}${tc}`,
    );
    if (!e.ok) console.log(`           ${String(e.error).slice(0, 200)}`);
    continue;
  }
  if (e.type === 'tool_result') {
    console.log(`  ${String(e.elapsedMs).padStart(7)}  ${e.ok ? 'tool' : 'ERR '}  ${String(e.tool).padEnd(18)} ${t(e.durationMs ?? 0).padStart(6)} chars=${e.resultChars ?? 0}${e.error ? ` err=${String(e.error).slice(0, 80)}` : ''}`);
    continue;
  }
  if (e.type === 'vfs_mutation') {
    console.log(`  ${String(e.elapsedMs).padStart(7)}  vfs   ${e.op.padEnd(6)} ${e.path} (${e.bytesBefore}→${e.bytesAfter}B)`);
    continue;
  }
  if (e.type === 'lsp_diagnostics') {
    console.log(`  ${String(e.elapsedMs).padStart(7)}  lsp   files=${e.filesChecked} errors=${e.errorCount} warnings=${e.warningCount} (${t(e.durationMs ?? 0)})`);
    continue;
  }
  if (e.type === 'egm_goldfish_audit') {
    console.log(`  ${String(e.elapsedMs).padStart(7)}  audit kind=${e.kind} verdict=${e.verdict} crit=${e.criticalCount} maj=${e.majorCount}`);
    continue;
  }
  if (e.type === 'subagent_spawn' || e.type === 'subagent_result') {
    console.log(`  ${String(e.elapsedMs).padStart(7)}  sub   ${e.type === 'subagent_spawn' ? 'spawn' : e.ok ? 'done ' : 'FAIL '} ${e.role} files=${JSON.stringify(e.filesWritten ?? e.ownedFiles ?? [])}`);
    continue;
  }
  if (e.type === 'gate') {
    const verdict = e.ok === false || e.pass === false ? 'FAIL' : e.ok === true || e.pass === true ? 'pass' : '-';
    const detail =
      e.name === 'playtest'
        ? `defects=${(e.defects ?? []).length} progress=${e.progress} restart=${e.restartWorked}`
        : e.name === 'review'
          ? `${e.verdict}: ${String(e.summary ?? '').slice(0, 80)}`
          : e.name === 'validate'
            ? `errors=${(e.errors ?? []).length} bytes=${e.bytes ?? '?'}`
            : e.name === 'smoke'
              ? `fps=${e.fps} blank=${e.blankScreen}`
              : e.name === 'visual'
                ? `score=${e.score} verdict=${e.verdict}`
                : '';
    console.log(`  ${String(e.elapsedMs).padStart(7)}  ${verdict.padEnd(4)}  gate:${String(e.name).padEnd(9)} ${detail}`);
    continue;
  }
  const summary = ['trace_start', 'start', 'plan', 'design', 'done', 'error', 'trace_end', 'compaction', 'checklist_update', 'asset_query', 'skill_loaded', 'bundle_build'].includes(e.type)
    ? Object.entries(e)
        .filter(([k]) => !['at', 'type', 'elapsedMs'].includes(k))
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60)}`)
        .join(' ')
    : '';
  console.log(`  ${String(e.elapsedMs).padStart(7)}  --    ${String(e.type).padEnd(16)} ${summary}`);
}
