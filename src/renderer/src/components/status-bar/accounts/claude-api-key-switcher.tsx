import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { ClaudeApiKeyDialog } from '@/components/settings/accounts/claude/ClaudeApiKeyDialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ClaudeRateLimitAccountsState } from '../../../../../shared/agent-accounts/managed-account-types'
import type { ClaudeStatusSwitchTarget } from './status-bar-runtime-targets'

export function useClaudeApiKeySwitcher({
  canAdd,
  accounts,
  active,
  disabled,
  setAccounts
}: {
  canAdd: boolean
  accounts: ClaudeRateLimitAccountsState['accounts']
  active?: ClaudeStatusSwitchTarget
  disabled: boolean
  setAccounts: (state: ClaudeRateLimitAccountsState) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const canOffer =
    canAdd &&
    !isWebClientLocation() &&
    !accounts.some((account) => account.authMethod === 'api-key')
  return {
    addItem: canOffer ? (
      <DropdownMenuItem
        disabled={disabled}
        onSelect={(event) => {
          event.preventDefault()
          setOpen(true)
        }}
      >
        <KeyRound className="size-3.5" />
        {t('accounts.claude.apiKey.addMenuItem', 'Add Anthropic API key…')}
      </DropdownMenuItem>
    ) : null,
    activeStatus: active?.isApiKey ? (
      <div role="status" className="text-xs text-muted-foreground">
        {active.detail}
      </div>
    ) : null,
    dialog: open ? (
      <ClaudeApiKeyDialog
        onClose={() => setOpen(false)}
        onSave={async (apiKey) => {
          setAccounts(await window.api.claudeAccounts.addApiKey({ apiKey }))
          await useAppStore.getState().fetchSettings()
        }}
      />
    ) : null
  }
}
