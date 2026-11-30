import type { BreezSdk } from '@breeztech/breez-sdk-spark/web'
import { retrieveRawInitData } from '@telegram-apps/sdk-react'
import { hash } from '@/helpers/crypto'
import { registerPaymentWebhook, type RegisterWebhookResponse } from '@/lib/wallet/api'
import { markProfileSynced } from '@/lib/wallet/session'
import { publishProfile } from './client'
import { isMockedTelegramEnv } from '@/lib/telegram/env'
import { getTelegramUsername } from '@/lib/telegram/username'
import { deriveNostrIdentity } from './identity'

/**
 * Publishes the wallet profile to the relays. This is the search
 * infrastructure, not a user-facing feature: the profile carries the
 * wallet's payment addresses, and `contact` tags carry the SHA-256 digest
 * of the Telegram username so other Brio wallets can find it by handle.
 */
export const syncWalletProfile = async (
  mnemonic: string,
  sdk: BreezSdk,
  btcAddress: string
) => {
  // A website session has no real Telegram identity or init data. Publishing
  // a profile with the synthetic web user would create a bogus Nostr record.
  if (isMockedTelegramEnv()) {
    console.info('Skipping Nostr profile sync outside Telegram.')
    return undefined
  }

  const telegramUsername = getTelegramUsername()
  if (!telegramUsername) {
    throw new Error('A Telegram username is required to be discoverable. Set a username in Telegram and try again.')
  }

  const lightningAddress = await sdk.getLightningAddress()
  if (!lightningAddress?.lightningAddress || !lightningAddress.lnurl?.url) {
    throw new Error('A Lightning address is required to publish the wallet profile.')
  }

  const contacts = [await hash(telegramUsername.toLowerCase())]
  const profileEvent = await publishProfile(mnemonic, {
    name: telegramUsername,
    display_name: telegramUsername,
    about: 'Brio Bitcoin wallet',
    lud16: lightningAddress.lightningAddress,
    lightningAddress: lightningAddress.lightningAddress,
    lnurl: lightningAddress.lnurl.url,
    btcAddress
  }, contacts)

  markProfileSynced()

  // Best-effort: offline-payment webhooks must never fail the profile
  // publish itself.
  try {
    await registerPaymentWebhookForWallet(mnemonic, sdk, btcAddress)
  } catch (error) {
    console.warn('Unable to register the payment webhook:', error)
  }

  return profileEvent
}

/**
 * Registers the wallet's offline-payment webhook with the Breez backend.
 * The backend generates a per-wallet token and returns the URL the SDK
 * should be called on; incoming Lightning receives and static (on-chain)
 * deposits then trigger a Telegram DM even when the app is closed.
 */
export const registerPaymentWebhookForWallet = async (
  mnemonic: string,
  sdk: BreezSdk,
  btcAddress?: string
) => {
  if (isMockedTelegramEnv()) return undefined

  const initData = retrieveRawInitData()
  if (!initData) throw new Error('Cannot retrieve Telegram init data.')

  const identity = await deriveNostrIdentity(mnemonic)
  const lightningAddress = await sdk.getLightningAddress()

  const response = await registerPaymentWebhook({
    nostrPublicKey: identity.publicKey,
    btcAddress,
    lightningAddress: lightningAddress?.lightningAddress
  })
  if (!response.ok) throw new Error(JSON.stringify(await response.json()))
  const { webhookUrl, secret } = await response.json() as RegisterWebhookResponse
  if (!webhookUrl || !secret) return undefined

  return sdk.registerWebhook({
    url: webhookUrl,
    secret,
    eventTypes: [
      { type: 'lightningReceiveFinished' },
      { type: 'staticDepositFinished' }
    ]
  })
}
