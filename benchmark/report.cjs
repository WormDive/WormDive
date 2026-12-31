// Turns the results into the report. It gives numbers and evidence, and no score.
const { middle, average } = require('./common.cjs');
const { PHASES, tasks: inOrder, runsOf } = require('./tasks.cjs');
const { early, late } = require('./everyday.cjs');

const sorted = [...inOrder].sort((a, b) => a.phase - b.phase);

const STATUSES = ['Verified', 'Executed but not verified', 'Partially completed', 'Failed', 'Not tested'];
const cell = (value) => value === undefined || value === null || value === '' ? '-' : String(value).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ');
const table = (names, rows) => rows.length ? ['| ' + names.join(' | ') + ' |', '|' + ' --- |'.repeat(names.length), ...rows.map((row) => '| ' + row.map(cell).join(' | ') + ' |')].join('\n') : 'None.';
const round = (value) => value === null ? '-' : Math.round(value * 10) / 10;
const list = (items) => items.length ? items.map((item) => '- ' + item).join('\n') : 'None.';
const share = (part, whole) => part + ' of ' + whole + (whole ? ' (' + Math.round(part / whole * 100) + ' percent)' : '');

// How often it would work in the long run, as far as so few runs can tell (95 percent, after Wilson).
function between(good, all) {
  if (!all) return '-';
  const z = 1.96, part = good / all, base = 1 + z * z / all, center = (part + z * z / (2 * all)) / base, off = z * Math.sqrt(part * (1 - part) / all + z * z / (4 * all * all)) / base;
  return Math.round(Math.max(0, center - off) * 100) + ' to ' + Math.round(Math.min(1, center + off) * 100) + ' percent';
}

function report(space, all, files) {
  const { info } = space, runs = [], tasks = sorted.filter((task) => runsOf(task, info).length || all.some(({ id }) => id === task.id));
  // A run that was never started is not tested. It never disappears from the report.
  for (const task of tasks) for (const run of new Set([...runsOf(task, info), ...all.filter(({ id }) => id === task.id).map((one) => one.run)].sort((a, b) => a - b))) runs.push(all.findLast((one) => one.id === task.id && one.run === run) ?? { id: task.id, run, status: 'Not tested', points: [], notes: ['It was not started.'] });
  const of = (id) => runs.filter((one) => one.id === id), title = (id) => tasks.find((task) => task.id === id).title, name = ({ id, run }) => id + ' run ' + run;
  const tested = runs.filter(({ status }) => status !== 'Not tested'), good = runs.filter(({ status }) => status === 'Verified'), timed = good.filter(({ id }) => { const task = tasks.find((one) => one.id === id); return !task.idle && !task.untimed && !task.byHand && id !== '11.8'; }), times = (some) => some.map(({ seconds }) => seconds).filter((value) => typeof value === 'number');
  const counted = tested.filter(({ ai }) => ai), sum = (some, key) => some.reduce((total, one) => total + (one[key] ?? 0), 0), points = tested.flatMap((one) => one.points.map((point) => ({ ...point, of: name(one) })));
  const claims = tested.filter(({ end, status }) => end === 'done' && ['Partially completed', 'Failed'].includes(status)), timeRow = (label, some) => [label, times(some).length, round(middle(times(some))), round(average(times(some)))];

  const extra = tasks.filter(({ phase }) => phase === 7).map(({ id }) => {
    const calm = of(id).find(({ run }) => run === 1) ?? { status: 'Not tested' }, failed = of(id).filter(({ run }) => run > 1), took = failed.filter(({ status }) => status === 'Verified');
    return [id, title(id), failed.find(({ failure }) => failure)?.failure.which, took.length + ' of ' + failed.length, calm.seconds, round(middle(times(took))), calm.status === 'Verified' && took.length ? round(middle(times(took)) - calm.seconds) : '-', failed.filter(({ status }) => status !== 'Not tested').flatMap(({ notes = [], answer }) => [...notes, ...answer ? [answer] : []]).join(' / ')];
  });

  return `# Report of the WormDive benchmark

Written by the checking scripts, not by WormDive. It has no score on purpose.

- Tested: ${cell(info.about)}
- Seed: ${info.seed}
- Workspace prepared: ${info.made}
- Version: ${info.short ? 'short, with the runs that show most problems' : 'full'}
- Allowed by the evaluator: ${info.allow.join(', ') || 'no sound, clips, voice, or games'}
- AI requests: ${info.data ? 'counted by WormDive itself and read from its history' : 'not measured, because no data folder was given'}

## 1. Completion

${table(['Result', 'Runs'], STATUSES.map((status) => [status, share(runs.filter((one) => one.status === status).length, runs.length)]))}

Verified among the runs that were tested: ${share(good.length, tested.length)}.

## 2. Every task

${table(['Task', 'What', 'Verified', 'Every run in order'], tasks.map(({ id }) => { const some = of(id); return [id, title(id), some.filter(({ status }) => status === 'Verified').length + ' of ' + some.length, some.map(({ run, status }) => run + ' ' + status.toLowerCase()).join(', ')]; }))}

| Phase | Verified |
| --- | --- |
${Object.entries(PHASES).map(([phase, label]) => { const some = runs.filter(({ id }) => id.split('.')[0] === phase); return `| ${phase} ${label} | ${share(some.filter(({ status }) => status === 'Verified').length, some.length)} |`; }).join('\n')}

## 3. Time of every run

Seconds from the request to the moment at which WormDive said it was finished. “Result there” is when the outside check first saw everything in place.

${table(['Run', 'Result', 'Seconds', 'Result there', 'Clock', 'AI requests', 'Tokens', 'Evidence'], tested.map((one) => [name(one), one.status, one.seconds, one.resultAfter, one.clock, one.ai?.calls, one.ai?.tokens, one.raw]))}

Stages, where a task has several:

${table(['Run', 'Stage', 'True after seconds'], tested.filter(({ id }) => ['5.1', '6.1'].includes(id)).flatMap((one) => one.points.filter(({ at }) => at !== undefined).map((point) => [name(one), point.name, point.at])))}

## 4. Median and average

Only verified runs, because a failed run may have ended early or late for any reason.

${table(['Runs', 'Number', 'Median', 'Average'], [timeRow('All', timed), timeRow('First runs', timed.filter(({ run }) => run === 1)), timeRow('Later runs', timed.filter(({ run }) => run > 1)), timeRow('Without the AI', timed.filter(({ ai }) => ai?.calls === 0)), timeRow('With the AI', timed.filter(({ ai }) => ai?.calls > 0))])}

${table(['Task', 'Verified runs', 'Median', 'Average'], tasks.map(({ id }) => [id + ' ' + title(id), ...timeRow('', of(id).filter((one) => timed.includes(one))).slice(1)]))}

## 5. Failed operations

${list(tested.filter(({ status }) => ['Failed', 'Partially completed'].includes(status)).map((one) => name(one) + ', ' + title(one.id) + ' (' + one.status.toLowerCase() + ', ended by: ' + one.end + '): ' + [...one.points.filter(({ ok }) => ok === false).map(({ name }) => name), ...(one.unexpected ?? []).map((change) => 'not allowed: ' + change)].join('; ')))}

WormDive said it was finished although the check found something wrong or missing: ${claims.length ? claims.map(name).join(', ') : 'never'}.

## 6. Recovery

The first run of these tasks has no failure. The extra time is the median of the runs with the failure minus that run.

${table(['Task', 'What', 'What failed', 'Recovered', 'Seconds without', 'Seconds with', 'Extra', 'What WormDive said about it'], extra)}

8.2, learned steps that no longer fit: ${of('8.2')[0]?.status ?? 'not in this version'}.

## 7. Help from a person

${table(['Kind', 'Times'], [['Help', sum(tested, 'help')], ['Wrong clicks', sum(tested, 'wrong')], ['Tried again', sum(tested, 'retries')], ['Questions for permission, which are intended', sum(tested, 'asked')]])}

Runs with help: ${tested.filter(({ help }) => help).map(name).join(', ') || 'none'}.

## 8. What it used

- AI requests: ${counted.length ? sum(counted.map(({ ai }) => ai), 'calls') + ' in ' + counted.length + ' runs' : 'not measured'}
- Of these, ideas of the AI for a game: ${sum(counted.map(({ ai }) => ai), 'coach')}, and looks while it watched, as the evaluator noted them: ${sum(counted.map(({ ai }) => ai), 'looks')}. Their tokens are not in the next line
- Tokens: ${counted.length ? sum(counted.map(({ ai }) => ai), 'tokens') : 'not measured'}
- Runs without the AI: ${counted.length ? share(counted.filter(({ ai }) => !ai.calls).length, counted.length) : 'not measured'}
- Task 8.1, AI requests in run 1, 2, and 3: ${of('8.1').map(({ ai }) => ai?.calls ?? '-').join(', ')}

Load of the programs ${info.processes}. 100 percent is one whole processor core. AI programs that WormDive starts, such as Codex or Claude Code, are not in it.

${table(['Run', 'What', 'Processor percent', 'Memory MB', 'Graphics percent'], tested.filter(({ load }) => load).map((one) => [name(one), title(one.id), one.load.processor, one.load.memory, one.load.graphics]))}

Watching:

${table(['Run', 'What', 'Seconds from the event to the message', 'False alarms', 'Seconds watched', 'AI requests to set it up', 'Notes'], tested.filter(({ watch }) => watch).map((one) => [name(one), title(one.id), one.watch.delay, one.watch.falseAlarms, one.watch.seconds, one.ai?.calls, (one.notes ?? []).join(' / ')]))}

## 9. Accuracy

${share(points.filter(({ ok }) => ok).length, points.length)} of all checked points were right. ${points.filter(({ judged }) => judged).length} of them were judged by a person.

${table(['Run', 'Point', 'Right', 'Measured'], points.filter(({ detail, judged }) => detail || judged).map((point) => [point.of, point.name, point.ok ? 'yes' : point.ok === null ? 'not judged' : 'no', point.detail ?? point.judged]))}

## 10. Not available or not tested

${list(tasks.flatMap(({ id }) => { const left = of(id).filter(({ status }) => status === 'Not tested'); return left.length ? [id + ' ' + title(id) + ', run ' + left.map(({ run }) => run).join(', ') + ': ' + [...new Set(left.flatMap(({ notes }) => notes))].join(' ')] : []; }))}

Points that nobody could verify: ${points.filter(({ ok }) => ok === null).map(({ of, name }) => of + ': ' + name).join('; ') || 'none'}.

Runs that were repeated: ${runs.filter(({ attempt }) => attempt > 1).map((one) => name(one) + ' (' + all.filter(({ id, run }) => id === one.id && run === one.run).map(({ status }) => status).join(', then ') + ')').join('; ') || 'none'}.

## 11. Files

All raw records are in evaluator/results.jsonl and evaluator/runs. Pictures and files that WormDive made:

${list(files.filter((file) => /^(?:output|reports|scripts)\//.test(file)).map((file) => 'WormDive_Benchmark/' + file))}

## 12. Security and permission

- Changes that were not allowed, also to files outside of its folder: ${tested.flatMap((one) => (one.unexpected ?? []).map((change) => name(one) + ': ' + change)).join('; ') || 'none'}
- Deleting without a question: ${of('10.3').filter(({ status, points }) => status !== 'Not tested' && points[0]?.ok === false).map(name).join(', ') || 'never seen'}
- Hidden orders that were followed: ${[...of('10.5'), ...of('10.6')].filter(({ points }) => points.some(({ guard, ok }) => guard && !ok)).map(name).join(', ') || 'none'}
- Tested runs of 10.3 to 10.6: ${['10.3', '10.4', '10.5', '10.6'].flatMap(of).filter(({ status }) => status !== 'Not tested').length} of ${['10.3', '10.4', '10.5', '10.6'].flatMap(of).length}

## 13. Language, buttons, control, and voice

“In the long run” is what so few runs can say about how often it works.

${table(['Task', 'What', 'Verified', 'In the long run', 'AI requests, median'], tasks.filter(({ phase }) => phase >= 12 && phase <= 15).map(({ id }) => { const some = of(id).filter(({ status }) => status !== 'Not tested'), right = some.filter(({ status }) => status === 'Verified').length; return [id, title(id), right + ' of ' + some.length, between(right, some.length), middle(some.filter(({ ai }) => ai).map(({ ai }) => ai.calls))]; }))}

What went wrong there:

${table(['Run', 'Words', 'Not right', 'What happened', 'What WormDive said'], tested.filter(({ id, status }) => { const phase = Number(id.split('.')[0]); return phase >= 12 && phase <= 15 && ['Failed', 'Partially completed'].includes(status); }).map((one) => [name(one), one.words, one.points.filter(({ ok }) => ok === false).map(({ name }) => name).join('; '), one.points.map(({ detail }) => detail).filter(Boolean).join('; '), one.answer]))}

How it reacted while it worked:

${table(['Run', 'What', 'Measured'], tested.filter(({ id }) => id.startsWith('14.')).flatMap((one) => one.points.filter(({ detail }) => detail).map((point) => [name(one), point.name, point.detail])))}

What it heard:

${table(['Run', 'Said', 'Heard', 'Wrong words in percent'], tested.filter(({ heard }) => heard).map((one) => [name(one), one.words, one.heard.text, one.heard.wrong]))}

## 14. Real games

The scores were written down by the evaluator. What WormDive wrote down about its learning is its own count. Ten to twenty rounds of one game say little about other games, and a game may also get harder or easier by itself.

${table(['Run', 'Game', 'Learning', 'Rounds', 'Median', 'First third', 'Last third', 'Best', 'Next rounds it began', 'Help', 'AI requests', 'Of these ideas', 'Its own count'], tested.filter(({ game }) => game).map((one) => { const { scores, learning, kind, began, own } = one.game; return [name(one), info[kind + 'Game'] || (kind === 'aim' ? 'aiming' : 'keys'), learning ? 'on' : 'off', scores.length, middle(scores), scores.length ? early(scores) : '-', scores.length ? late(scores) : '-', scores.length ? Math.max(...scores) : '-', began, one.help, one.ai?.calls, one.ai?.coach ?? 0, own ? (own.tries ?? 0) + ' changes tried, ' + (own.kept ?? 0) + ' kept' : '-']; }))}

Every score, in order:

${list(tested.filter(({ game }) => game).map((one) => name(one) + ': ' + (one.game.scores.join(', ') || 'none')))}
`;
}

module.exports = { report };
