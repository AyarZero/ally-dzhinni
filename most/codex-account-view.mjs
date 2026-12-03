export function publicCodexAccounts(codexAccounts) {
  if (!codexAccounts) return null
  return {
    active: codexAccounts.active,
    multi: codexAccounts.multi,
    accounts: (codexAccounts.accounts || []).map(({ id, nick, active, authenticated, quota, resetOffer, login }) => ({
      id, nick, active, authenticated, quota,
      resetOffer: resetOffer && typeof resetOffer.creditId === 'string' && resetOffer.creditId
        ? { creditId: resetOffer.creditId, windows: Array.isArray(resetOffer.windows) ? resetOffer.windows.filter(w => typeof w === 'string') : [] }
        : null,
      ...(login?.running ? { login: { running: true } } : {}),
    }))
  }
}
