const { ProviderError, askOnce, runProvider } = require('./providers.cjs');

// A server that is down or refuses the key. A mistake in the request itself would fail everywhere.
const DOWN = [401, 408, 500, 502, 503, 504, 529];
const missing = (config, error) => config.client ? /was not found|could not start|no longer there|did not answer/.test(error.message)
  : !error.limit && (DOWN.includes(error.status) || (error instanceof TypeError && error.message === 'fetch failed'));

class ProviderRouter {
  constructor() {
    this.limits = new Map();
  }

  key(pool, account) { return (account.provider ?? pool.provider) + ':' + account.id; }

  reset(provider, id) { this.limits.delete(provider + ':' + id); }

  // One question without the desktop. It uses the accounts in the same order as a task and never asks the user about another one.
  async ask({ pool, question, signal, fetcher, onUsage }) {
    let last;
    for (const account of pool.accounts) {
      const id = this.key(pool, account), hold = this.limits.get(id);
      if (hold?.retryAt > Date.now()) { last ??= new Error('Every account is waiting for its limit to reset.'); continue; }
      let config;
      try {
        config = pool.resolve(account);
        return await askOnce(config, question, signal, { fetcher, onUsage });
      } catch (error) {
        signal.throwIfAborted();
        last = error;
        if (config && error.limit) this.limits.set(id, { limit: error.limit, retryAt: error.retryAt ?? Date.now() + 60_000 });
        if (!pool.fallbackEnabled || (config && !error.limit && !missing(config, error))) break;
      }
    }
    throw last ?? new Error('Choose an account for ' + pool.label + ' under AI.');
  }

  // offer: asked when nothing else is left. It returns more accounts when the user agrees to one.
  async run({ pool, preferred, offer, onAccount, onResponse, onWords, controller, session, prompt, context, signal, progress, fetcher, extra }) {
    const ordered = preferred && pool.accounts.some(({ id }) => id === preferred)
      ? [...pool.accounts.filter(({ id }) => id === preferred), ...pool.accounts.filter(({ id }) => id !== preferred)]
      : [...pool.accounts];
    const more = async (account, error) => {
      if (!offer || account !== ordered.at(-1)) return false;
      const accounts = await offer(ordered[0], error, ordered);
      signal.throwIfAborted();
      if (!accounts?.length) return false;
      ordered.push(...accounts);
      pool.accounts.push(...accounts);
      return pool.fallbackEnabled = true;
    };
    let previous;
    let lastError;
    let limited = false;

    for (const account of ordered) {
      signal.throwIfAborted();
      const id = this.key(pool, account);
      const hold = this.limits.get(id);
      if (pool.fallbackEnabled && hold?.retryAt > Date.now()) {
        previous = { account, limit: hold.limit };
        limited = true;
        await more(account, { limit: hold.limit });
        continue;
      }
      if (hold) this.limits.delete(id);
      let config;
      try { config = pool.resolve(account); }
      catch (error) {
        // Not set up is no reason to stop while another choice is ready.
        if ((error.changed || !await more(account, Object.assign(error, { limit: 'unavailable' }))) && (!pool.fallbackEnabled || account === ordered.at(-1))) throw lastError ?? error;
        previous = { account, limit: 'unavailable' };
        lastError = error;
        continue;
      }
      onAccount(account, previous);
      const resume = previous || progress.effects.length
        ? [
            'Continue from the current screen. Earlier desktop actions may already have changed it. Do not replay completed actions.',
            ...progress.effects.slice(-24),
          ].join('\n')
        : '';
      try {
        return await runProvider({
          config, controller, session, prompt, context: [context, resume].filter(Boolean).join('\n\n'),
          extra, signal, fetcher, progress, onResponse, onWords,
          // With another account ready, switching beats waiting.
          waitForRate: !pool.fallbackEnabled || ordered.length === 1,
        });
      } catch (error) {
        signal.throwIfAborted();
        const gone = missing(config, error);
        if (!gone && !(error instanceof ProviderError && error.limit)) throw error;
        if (gone) Object.assign(error, { limit: 'unavailable', retryAt: Date.now() + 60_000 });
        if (!await more(account, error) && !pool.fallbackEnabled) throw error;
        this.limits.set(id, { limit: error.limit, retryAt: error.retryAt });
        previous = { account, limit: error.limit };
        lastError = error;
      }
    }
    if (lastError) throw new Error(lastError.message + (ordered.length > 1 ? ' Nothing else that you set up is available either.' : ''));
    if (limited) throw new Error('Every account is waiting for its limit to reset. Choose a different one under AI.');
    throw new Error('Choose an account for ' + pool.label + ' under AI.');
  }
}

module.exports = { ProviderRouter };

