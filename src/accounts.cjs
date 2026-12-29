const { randomUUID } = require('node:crypto');
const { providers } = require('./providers.cjs');

const DEFAULT_ACCOUNT = 'default';
const MAX_ACCOUNTS = 20;

function defaultAccount(provider) {
  const { model, base } = providers[provider];
  return { id: DEFAULT_ACCOUNT, name: 'Default', model, base, priority: 10, fallback: true };
}

function providerProfiles(provider, profiles) {
  const stored = profiles[provider] ?? {};
  if (Array.isArray(stored.accounts) && stored.accounts.length) {
    return {
      active: stored.accounts.some(({ id }) => id === stored.active) ? stored.active : stored.accounts[0].id,
      fallbackEnabled: stored.fallbackEnabled !== false,
      accounts: stored.accounts,
    };
  }
  // A previous WormDive install stored one credential directly under the provider.
  const { model, base, secret } = stored;
  const account = defaultAccount(provider);
  return {
    active: account.id, fallbackEnabled: true,
    accounts: [{ ...account, model: model ?? account.model, base: base ?? account.base, ...(secret ? { secret } : {}) }],
  };
}

function activeAccount(provider, profiles) {
  const group = providerProfiles(provider, profiles);
  return group.accounts.find(({ id }) => id === group.active);
}

function savedAccount(provider, group, input, encrypt) {
  const existing = group.accounts.find(({ id }) => id === input.accountId);
  if (!existing && input.accountId) throw new Error('This account no longer exists. Choose another one.');
  if (!existing && group.accounts.length >= MAX_ACCOUNTS) throw new Error('This provider already has 20 accounts.');
  if (group.accounts.some((account) => account.id !== existing?.id &&
    account.name.toLowerCase() === input.accountName.toLowerCase())) {
    throw new Error('Account names must be unique within a provider.');
  }
  const account = {
    ...(existing ?? defaultAccount(provider)),
    id: existing?.id ?? randomUUID(),
    name: input.accountName, model: input.model, blind: input.blind ?? (input.model === existing?.model && !!existing?.blind), effort: input.effort ?? existing?.effort ?? '',
    base: provider === 'compatible' || providers[provider].client ? input.base : providers[provider].base,
    priority: input.priority, fallback: input.includeInFallback,
  };
  if (input.removeKey) delete account.secret;
  if (input.key) account.secret = encrypt(input.key);
  return {
    active: account.id, fallbackEnabled: input.fallbackEnabled,
    accounts: existing
      ? group.accounts.map((saved) => saved.id === account.id ? account : saved)
      : [...group.accounts, account],
  };
}

function removeAccount(provider, group, id) {
  const accounts = group.accounts.filter((account) => account.id !== id);
  if (accounts.length === group.accounts.length) throw new Error('This account no longer exists.');
  if (!accounts.length) return providerProfiles(provider, {});
  return { ...group, active: group.active === id ? accounts[0].id : group.active, accounts };
}

function accountPlan(group, canUse) {
  const primary = group.accounts.find(({ id }) => id === group.active);
  if (!group.fallbackEnabled) return { accounts: [primary], fallbackEnabled: false };
  const backups = group.accounts.filter((account) =>
    account.id !== group.active && account.fallback && canUse(account))
    .sort((left, right) => left.priority - right.priority);
  return { accounts: [primary, ...backups], fallbackEnabled: backups.length > 0 };
}

module.exports = { DEFAULT_ACCOUNT, providerProfiles, activeAccount, savedAccount, removeAccount, accountPlan };

