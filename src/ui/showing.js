// The sign in the bar while the user shows a task: how many steps were seen, and whether WormDive looks away.
// It is there from before the first click is seen until watching has really stopped. A click stops it.
// After that it offers to keep the steps, which are listed in the reply. The trash can throws them away.
(() => {
  const api = window.wormdive, done = document.getElementById('hud-showing'), drop = document.getElementById('hud-showing-drop'), text = done.querySelector('span');
  const PAUSED = { shut: 'Not watching, because you asked me to look away. Say “continue” to go on.', task: 'Not watching while I work.', away: 'Not watching while the PC is locked.', private: 'Not watching this private window.', secret: 'You are typing a password. WormDive does not read it.' };
  const report = (error) => api.call('report', String(error.message ?? error).replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000)).catch(() => {});
  function show({ showing }) {
    done.hidden = drop.hidden = !showing;
    if (!showing) return;
    const { steps, paused, ended } = showing, count = steps + (steps === 1 ? ' step' : ' steps');
    text.textContent = ended ? 'Keep ' + count : paused ? 'Paused · Stop' : 'Watching · ' + steps + ' · Stop';
    done.setAttribute('aria-pressed', !ended);
    done.classList.toggle('looks-away', !!paused);
    const title = ended ? 'Stopped watching. Nothing is kept yet. Click to keep the steps that WormDive showed you.' : (PAUSED[paused] ?? 'Watching what you do, to learn it: ' + count + ' so far.') + '\nClick to stop.';
    // Setting it again would close an open tooltip.
    if (done.title !== title) done.title = title;
    done.setAttribute('aria-label', (ended ? 'Keep what was shown. ' : 'Stop watching. ') + count + (paused ? ', paused' : ''));
  }
  for (const [button, what] of [[done, 'done'], [drop, 'drop']]) button.addEventListener('click', async () => {
    done.disabled = drop.disabled = true;
    try { await api.call('showing', { what }); } catch (error) { report(error); } finally { done.disabled = drop.disabled = false; }
  });
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
})();
