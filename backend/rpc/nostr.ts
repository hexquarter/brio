import { SimplePool, verifyEvent, type Event, type Filter } from 'nostr-tools'
import type { Env } from '../env.js'

// Nostr is only an infrastructure layer here: relays store the wallet
// profiles and payment records. The backend never signs or publishes
// events; it only reads the payment records that wallets publish so it can
// send the Telegram notification.

const RELAY_TIMEOUT_MS = 5000

export const getRelays = (env: Env) => {
  const relays = env.NOSTR_RELAYS?.split(',').map(relay => relay.trim()).filter(Boolean)
  if (!relays?.length) throw new Error('NOSTR_RELAYS must contain at least one relay URL.')
  return relays
}

export const queryEvents = async (env: Env, filter: Filter) => {
  const relays = getRelays(env)
  const pool = new SimplePool()
  try {
    const events = await pool.querySync(relays, filter, { maxWait: RELAY_TIMEOUT_MS })
    return events.filter(verifyEvent)
  } finally {
    pool.close(relays)
  }
}

export const getEventById = async (env: Env, id: string): Promise<Event | null> => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const events = await queryEvents(env, { ids: [id], limit: 1 })
    const event = events.find(candidate => candidate.id === id)
    if (event) return event
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 750))
  }
  return null
}

const tagValue = (event: Event, name: string) =>
  event.tags.find(([tag]) => tag === name)?.[1]

export const getPaymentEvent = async (env: Env, id: string) => {
  const event = await getEventById(env, id)
  if (!event || event.kind !== 30078) return null
  if (!event.tags.some(([name, value]) => name === 't' && value === 'brio-payment')) return null
  return event
}

export const getPaymentRecipient = (event: Event) => ({
  publicKey: tagValue(event, 'p')
})

// The reference the Telegram deep link opens: the Lightning payment hash
// when the wallet published one, otherwise the payment id from the `d` tag.
export const readPaymentReference = (event: Event): string => {
  const paymentHash = tagValue(event, 'payment_hash')
  if (paymentHash) return paymentHash
  const d = tagValue(event, 'd') ?? ''
  return d.startsWith('brio:payment:') ? d.slice('brio:payment:'.length) : d
}
