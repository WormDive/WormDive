const state = document.getElementById('state'), on = document.getElementById('on');

async function show(message) {
  const { linked, paused, problem } = await chrome.runtime.sendMessage(message);
  on.checked = !paused;
  state.textContent = paused ? 'Turned off in this browser.' : linked ? 'Connected.' : /not found|forbidden/i.test(problem) ? 'Not set up. In WormDive, open Connections and choose Set up under Browser.' : 'Waiting. Open WormDive on this PC.';
}

on.addEventListener('change', () => show({ pause: !on.checked }));
show({});
setTimeout(show, 900, {});
