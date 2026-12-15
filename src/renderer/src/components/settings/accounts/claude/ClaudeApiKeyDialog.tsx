import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'

export function ClaudeApiKeyDialog(props: ApiKeyDialogProps): React.JSX.Element {
  return <ProviderApiKeyDialog {...props} provider="claude" />
}

type ApiKeyDialogProps = {
  replacing?: boolean
  onClose: () => void
  onSave: (apiKey: string) => Promise<void>
}

export function ProviderApiKeyDialog({
  provider,
  replacing,
  onClose,
  onSave
}: ApiKeyDialogProps & { provider: 'claude' | 'codex' }): React.JSX.Element {
  const t = useTranslate()
  const isCodex = provider === 'codex'
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (pending) {
      return
    }
    const key = draft.trim()
    const valid = isCodex
      ? /^sk-[A-Za-z0-9_-]{20,}$/.test(key) && !key.startsWith('sk-ant-')
      : /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)
    if (!valid) {
      setError(
        isCodex
          ? t('accounts.codex.apiKey.invalid', 'Enter an OpenAI API key.')
          : t('accounts.claude.apiKey.invalid', 'Enter an Anthropic API key.')
      )
      return
    }
    setPending(true)
    setError(null)
    try {
      await onSave(key)
      setDraft('')
      onClose()
    } catch {
      setError(
        t(
          'accounts.claude.apiKey.saveFailed',
          'Could not save the key. Check that secure storage is available and try again.'
        )
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent size="form" busy={pending}>
        <DialogHeader>
          <DialogTitle>
            {isCodex
              ? replacing
                ? t('accounts.codex.apiKey.replaceTitle', 'Replace OpenAI API key')
                : t('accounts.codex.apiKey.addTitle', 'Add OpenAI API key')
              : replacing
                ? t('accounts.claude.apiKey.replaceTitle', 'Replace Anthropic API key')
                : t('accounts.claude.apiKey.addTitle', 'Add Anthropic API key')}
          </DialogTitle>
          <DialogDescription>
            {isCodex
              ? t(
                  'accounts.codex.apiKey.description',
                  'Codex saves the key in this device’s credential store. Select this account to bill new Codex sessions to your OpenAI API account.'
                )
              : t(
                  'accounts.claude.apiKey.description',
                  'Orca encrypts the key on this device. Select this account to bill new Claude sessions through your Anthropic API account.'
                )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <Label htmlFor={inputId}>{t('accounts.claude.apiKey.inputLabel', 'API key')}</Label>
            <Input
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={1024}
              value={draft}
              disabled={pending}
              aria-invalid={error !== null}
              aria-describedby={error ? `${inputId}-error` : undefined}
              onChange={(event) => {
                setDraft(event.target.value)
                setError(null)
              }}
            />
            {error ? <DialogError id={`${inputId}-error`}>{error}</DialogError> : null}
          </div>
          <DialogFooter>
            <DialogCancel />
            <Button size="sm" type="submit" disabled={pending || !draft.trim()}>
              {pending
                ? t('accounts.claude.apiKey.saving', 'Saving…')
                : t('accounts.claude.apiKey.save', 'Save key')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
