import { nip19 } from 'nostr-tools'
import { fetchNostrProfile, lookupProfile } from './client'

/**
 * Resolves a payment recipient entered in the send flow. A Brio wallet can
 * pay
 * - a Telegram handle (contact-hash profile lookup on the relays),
 * - an npub / nprofile / hex key (kind 0 profile on the relays),
 * - a plain Lightning address.
 */
export type ResolvedRecipient = {
  // What to show as the recipient, e.g. '@handle' or 'npub1…abc'
  label: string
  // Nostr public key when one could be resolved (hex)
  publicKey?: string
  // Lightning address or LNURL-pay endpoint for the Breez SDK
  address: string
  btcAddress?: string
  // True when resolved through a Telegram handle (payment receipts are
  // addressed by the contact hash tag).
  isTelegramHandle: boolean
}

const HEX_PUBKEY_PATTERN = /^[0-9a-f]{64}$/i
const NPUB_PATTERN = /^npub1[02-9ac-hj-np-z]+$/i
const NPROFILE_PATTERN = /^nprofile1[02-9ac-hj-np-z]+$/i
const LIGHTNING_ADDRESS_PATTERN = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/

const shortenNpub = (pubkey: string): string => {
  try {
    const npub = nip19.npubEncode(pubkey)
    return `${npub.slice(0, 12)}…${npub.slice(-6)}`
  } catch {
    return `${pubkey.slice(0, 10)}…${pubkey.slice(-6)}`
  }
}

const pickAddress = (profile?: {
  lightningAddress?: string
  lud16?: string
  lnurl?: string
}): string | undefined =>
  profile?.lightningAddress ?? profile?.lud16 ?? profile?.lnurl

const profileFromPublicKey = async (
  publicKey: string
): Promise<ResolvedRecipient | null> => {
  const fetched = await fetchNostrProfile(publicKey)
  const address = pickAddress(fetched?.profile)
  if (!address) return null
  return {
    label: shortenNpub(publicKey),
    publicKey,
    address,
    btcAddress: fetched?.profile.btcAddress,
    isTelegramHandle: false
  }
}

export const resolveRecipient = async (rawInput: string): Promise<ResolvedRecipient | null> => {
  const input = rawInput.trim()
  if (!input) return null

  if (LIGHTNING_ADDRESS_PATTERN.test(input)) {
    return { label: input, address: input, isTelegramHandle: false }
  }

  if (NPUB_PATTERN.test(input) || NPROFILE_PATTERN.test(input) || HEX_PUBKEY_PATTERN.test(input)) {
    let publicKey: string | null = null
    if (HEX_PUBKEY_PATTERN.test(input)) {
      publicKey = input.toLowerCase()
    } else {
      try {
        const decoded = nip19.decode(input)
        if (decoded.type === 'npub') publicKey = decoded.data as string
        if (decoded.type === 'nprofile') publicKey = (decoded.data as { pubkey: string }).pubkey
      } catch {
        return null
      }
    }
    if (!publicKey) return null
    return profileFromPublicKey(publicKey)
  }

  // Bare Telegram handle (with or without @): the contact-hash profile
  // lookup via the relays.
  const stripped = input.startsWith('@') ? input.slice(1) : input
  const found = await lookupProfile(stripped)
  if (!found) return null
  return {
    label: `@${stripped}`,
    publicKey: found.publicKey,
    address: found.address,
    btcAddress: found.btcAddress,
    isTelegramHandle: true
  }
}
