import { getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { rejectRemoteSelectionFlags } from '../dispatch/remote-selection-flag-rejection'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { mountMoveAccount } from './mounted-account-move'

type MountedAccountListing = { id: string; kind: string; folder: string }

function requireLocalHost(ctx: HandlerContext, subcommand: string): void {
  rejectRemoteSelectionFlags(
    ctx.flags,
    `\`orca account ${subcommand}\`. Run it on the host whose accounts you want to manage.`
  )
}

function formatMountedAccount(account: MountedAccountListing): string {
  return `${account.id}  ${account.kind}  ${account.folder}`
}

export const MOUNTED_ACCOUNT_HANDLERS: Record<string, CommandHandler> = {
  'account mount-move': mountMoveAccount,
  'account watch-status': async (ctx) => {
    requireLocalHost(ctx, 'watch-status')
    const value = ctx.flags.get('after')
    const after =
      value === undefined
        ? 0
        : typeof value === 'string' && /^\d+$/.test(value)
          ? Number(value)
          : -1
    if (!Number.isSafeInteger(after) || after < 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide a non-negative integer for --after.'
      )
    }
    const response = await ctx.client.call('accounts.mountWatchStatus', { after })
    printResult(response, ctx.json, (result) => JSON.stringify(result, null, 2))
  },
  'account mount': async (ctx) => {
    requireLocalHost(ctx, 'mount')
    const result = await ctx.client.call<MountedAccountListing>('accounts.mount', {
      folder: getRequiredStringFlag(ctx.flags, 'folder'),
      kind: getRequiredStringFlag(ctx.flags, 'kind')
    })
    printResult(result, ctx.json, formatMountedAccount)
  },
  'account mount-list': async (ctx) => {
    requireLocalHost(ctx, 'mount-list')
    const result = await ctx.client.call<MountedAccountListing[]>('accounts.mountList')
    printResult(result, ctx.json, (rows) =>
      rows.length ? rows.map(formatMountedAccount).join('\n') : 'No mounted accounts.'
    )
  },
  'account mount-remove': async (ctx) => {
    requireLocalHost(ctx, 'mount-remove')
    const result = await ctx.client.call<{ removed: string }>('accounts.mountRemove', {
      folder: getRequiredStringFlag(ctx.flags, 'folder')
    })
    printResult(result, ctx.json, ({ removed }) => `Removed mounted account ${removed}.`)
  }
}
