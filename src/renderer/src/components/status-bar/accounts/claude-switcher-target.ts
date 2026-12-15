import { translate } from '@/i18n/i18n'
import { getClaudeAccountOrganizationLabel } from '@/lib/provider-accounts/claude-account-label'
import { getManagedAccountInlineLabel } from '../../../../../shared/agent-accounts/managed-account-display-names'
import type { ClaudeManagedAccountSummary } from '../../../../../shared/agent-accounts/managed-account-types'
import {
  getCodexStatusRuntimeLabel,
  type ClaudeStatusSwitchTarget,
  type CodexStatusRuntimeTarget
} from './status-bar-runtime-targets'

export function claudeSwitcherTarget(
  account: ClaudeManagedAccountSummary,
  usable: ClaudeManagedAccountSummary | undefined,
  active: boolean,
  runtimeTarget: CodexStatusRuntimeTarget
): ClaudeStatusSwitchTarget {
  const needsSignIn = !!account.needsSignIn
  const base = {
    id: account.id,
    usageAccountId: usable?.id ?? account.id,
    usableAccountId: usable?.id ?? null,
    ...(account.runsOnSystemDefault ? { runsOnSystemDefault: true } : {}),
    active,
    runtimeTarget
  }
  if (account.authMethod === 'api-key') {
    return {
      ...base,
      isApiKey: true,
      label: getManagedAccountInlineLabel({
        ...account,
        email: translate('accounts.claude.apiKey.accountLabel', 'Anthropic API key')
      }),
      detail: needsSignIn
        ? translate('accounts.claude.apiKey.replaceHint', 'Replace the key in Settings')
        : translate('accounts.claude.apiKey.billing', 'API billing'),
      ...(needsSignIn ? { disabled: true, needsSignIn: true } : {})
    }
  }
  const organization =
    getClaudeAccountOrganizationLabel(account) ??
    translate('accounts.claude.personalOrganization', 'Personal')
  return {
    ...base,
    label: getManagedAccountInlineLabel(account),
    detail: [
      needsSignIn
        ? translate('auto.components.status.bar.StatusBar.signedOutAccounts', 'Signed out')
        : null,
      organization,
      runtimeTarget.runtime === 'wsl' ? getCodexStatusRuntimeLabel(runtimeTarget) : null
    ]
      .filter(Boolean)
      .join(' · '),
    ...(needsSignIn
      ? {
          disabled: true,
          needsSignIn: true,
          hint: translate('accounts.claude.signInRequired', 'Sign in again to use this account')
        }
      : {})
  }
}
