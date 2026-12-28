(() => {
  const api = window.wormdive;
  const button = document.getElementById('hud-meeting');
  const plain = (error) => error.message.replace(/^Error invoking remote method 'wormdive': (?:Error: )?/, '').slice(0, 1000);
  const report = (error) => { api.call('report', plain(error)).catch(() => {}); };

  button.addEventListener('click', () => api.call('meeting-open').catch(report));
  api.on('listen', async (on) => {
    const audio = window.wormdiveMeetingAudio;
    try {
      if (on) await audio.start({
        onUtterance: (utterance) => { window.wormdiveHeard = api.call('meeting-heard', utterance).catch(report); },
        onProblem: report,
      });
      else { audio.stop(); await window.wormdiveHeard; }
      await api.call('meeting-ready', '');
    } catch (error) { api.call('meeting-ready', plain(error)).catch(() => {}); }
  });
  function show(state) {
    button.setAttribute('aria-pressed', !!state.meeting);
    button.title = state.meeting ? 'Writing down this meeting. Open it to read along or stop.' : 'Meeting. Writes down who says what in any call or video on this PC.';
    button.setAttribute('aria-label', state.meeting ? 'Open the meeting' : 'Start a meeting');
  }
  api.on('state', show);
  api.call('state').then(show).catch(() => {});
})();
