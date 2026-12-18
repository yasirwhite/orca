import {
  MountedAccountRegisterParams,
  MountedAccountRemoveParams
} from '../../../../../shared/rpc-contract/accounts/accounts-params'
import {
  listMountedAccounts,
  registerMountedAccount,
  removeMountedAccount
} from '../../../../agent-session/accounts/mounted-accounts'
import { defineMethod, notShared, type RpcContext } from '../../core'

function requireLocal(clientKind: RpcContext['clientKind']): void {
  if (clientKind !== undefined) {
    throw new Error('Manage mounted accounts on the Orca host.')
  }
}

export const MOUNTED_ACCOUNT_METHODS = [
  defineMethod({
    name: 'accounts.mount',
    ...notShared('accounts-admin'),
    params: MountedAccountRegisterParams,
    handler: ({ folder, kind }, { clientKind }) => {
      requireLocal(clientKind)
      return registerMountedAccount(folder, kind)
    }
  }),
  defineMethod({
    name: 'accounts.mountList',
    ...notShared('accounts-admin'),
    params: null,
    handler: (_params, { clientKind }) => {
      requireLocal(clientKind)
      return listMountedAccounts()
    }
  }),
  defineMethod({
    name: 'accounts.mountRemove',
    ...notShared('accounts-admin'),
    params: MountedAccountRemoveParams,
    handler: async ({ folder }, { clientKind }) => {
      requireLocal(clientKind)
      await removeMountedAccount(folder)
      return { removed: folder }
    }
  })
]
