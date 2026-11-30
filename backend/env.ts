export interface Env {
  BOT_TOKEN: string
  NOSTR_RELAYS: string
  BOT_USERNAME?: string
  TELEGRAM_WEBHOOK_SECRET?: string
  ENVIRONMENT?: string
  ALLOW_UNVERIFIED_TELEGRAM_DEV?: string
  // Secret used to derive the per-wallet webhook token. Falls back to
  // BOT_TOKEN when not set.
  WEBHOOK_HMAC_SECRET?: string
  // Optional KV namespace. Enables the wallet registry used by the Spark
  // webhook handler and the payment notification RPC.
  BRIO_KV?: KVNamespace
}
