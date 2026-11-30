import * as z from 'zod'
import type { Env } from '../../env.js'
import { json } from '../../http.js'
import { getBotInfo, sendTelegramMessage } from '../../bot/index.js'
import { verifyTelegramUser } from '../telegram-auth.js'
import { getPaymentEvent, getPaymentRecipient, readPaymentReference } from '../nostr.js'
import { readWalletRegistry } from '../../webhooks/common.js'

const NotifySchema = z.object({
  paymentEventId: z.string().regex(/^[0-9a-f]{64}$/i),
  tgInitData: z.string().min(1)
})

export const notifyPaymentHandler = async (payload: unknown, env: Env) => {
  const parsed = NotifySchema.safeParse(payload)
  if (!parsed.success) return json({ error: parsed.error }, 400)

  const telegramUser = await verifyTelegramUser(parsed.data.tgInitData, env)
  if (!telegramUser) return json({ error: 'invalid or expired Telegram init data' }, 401)

  try {
    const paymentEvent = await getPaymentEvent(env, parsed.data.paymentEventId)
    if (!paymentEvent) return json({ error: 'payment event not found' }, 404)

    // Consistency check: when the sending wallet is in the registry, its
    // chat id must match the Telegram user that sent the notification
    // request. Wallets without a webhook registration are accepted.
    const sender = await readWalletRegistry(env, paymentEvent.pubkey)
    if (sender && sender.chatId !== telegramUser.id) {
      return json({ error: 'payment does not belong to this Telegram user' }, 403)
    }

    // The recipient must have registered for payment notifications; the
    // registry is keyed by the recipient's Nostr public key from the `p` tag.
    const recipient = getPaymentRecipient(paymentEvent)
    if (!recipient.publicKey) {
      return json({ error: 'payment has no known recipient' }, 400)
    }
    const recipientWallet = await readWalletRegistry(env, recipient.publicKey)
    if (!recipientWallet) {
      return json({ error: 'payment recipient has no registered wallet' }, 404)
    }

    const bot = await getBotInfo(env)
    const paymentReference = readPaymentReference(paymentEvent)
    const startParam = encodeURIComponent(new URLSearchParams({ payment: paymentReference }).toString())
    const miniAppUrl = `https://t.me/${bot.username}?startapp=${startParam}`

    await sendTelegramMessage(
      env,
      recipientWallet.chatId,
      '⚡ You just received a payment',
      { inline_keyboard: [[{ text: 'Check it out', url: miniAppUrl }]] }
    )

    return json({ status: 'ok' })
  } catch (error) {
    console.error('Telegram payment notification failed:', error)
    return json({ error: 'unable to notify Telegram recipient' }, 503)
  }
}
