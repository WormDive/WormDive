const { ProviderError, runProvider } = require('./providers.cjs');

class ProviderRouter {
  constructor() {
    this.limits = new Map();
  }

  key(pool, account) { return (account.provider ?? pool.provider) + ':' + account.id; }

  reset(provider, id) { this.limits.delete(provider + ':' + id); }

  async run({ pool, preferred, onAccount, onResponse, controller, session, prompt, context, custom, signal, progress, fetcher, extra }) {
    const ordered = preferred && pool.accounts.some(({ id }) => id === preferred)
      ? [...pool.accounts.filter(({ id }) => id === preferred), ...pool.accounts.filter(({ id }) => id !== preferred)]
      : pool.accounts;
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
        continue;
      }
      if (hold) this.limits.delete(id);
      let config;
      try { config = pool.resolve(account); }
      catch (error) {
        // Not set up is no reason to stop while another choice is ready.
        if (!pool.fallbackEnabled || account === ordered.at(-1)) throw lastError ?? error;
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
          extra, custom, signal, fetcher, progress, onResponse,
          // With another account ready, switching beats waiting.
          waitForRate: !pool.fallbackEnabled || ordered.length === 1,
        });
      } catch (error) {
        signal.throwIfAborted();
        const missing = config.client && /was not found|could not start|no longer there|did not answer/.test(error.message);
        if (!pool.fallbackEnabled || !missing && !(error instanceof ProviderError && error.limit)) throw error;
        if (missing) Object.assign(error, { limit: 'unavailable', retryAt: Date.now() + 60_000 });
        this.limits.set(id, { limit: error.limit, retryAt: error.retryAt });
        previous = { account, limit: error.limit };
        lastError = error;
      }
    }
    if (lastError) throw new Error(lastError.message + (ordered.length > 1 ? ' The other accounts are limited too.' : ''));
    if (limited) throw new Error('Every account is waiting for its limit to reset. Choose a different one in Settings.');
    throw new Error('Choose an account for ' + pool.label + ' in Settings.');
  }
}

module.exports = { ProviderRouter };

