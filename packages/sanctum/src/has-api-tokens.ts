/**
 * `HasApiTokens` — the Laravel Sanctum `HasApiTokens` trait equivalent, as a helper bound to a
 * {@link TokenStore} and a tokenable owner.
 *
 * Plinth has no PHP traits, so instead of mixing methods into a model class this returns a small
 * object whose `createToken` / `tokens` / `tokenCan` are pre-bound to one owner. The owner's id and
 * (optional) morph type are stamped onto every token it issues, and `tokens()` lists only that
 * owner's tokens.
 */
import { createToken } from './factory'
import { WILDCARD_ABILITY } from './token'

import type { CreateTokenSeams, NewAccessToken } from './factory'
import type { TokenStore } from './store'
import type { PersonalAccessToken } from './token'

/** The owning model of a set of tokens — its primary key and optional morph type. */
export interface Tokenable {
  /** The owner's primary key, stamped as `tokenableId` on issued tokens. */
  id: string | number
  /** The owner's morph type/name, stamped as `tokenableType` on issued tokens. */
  type?: string
}

/** The per-token inputs accepted by {@link HasApiTokens.createToken} (owner is already bound). */
export interface HasApiTokensCreateOptions {
  /** A human-readable name for the token. */
  name: string
  /** The abilities to grant; defaults to `['*']`. */
  abilities?: string[]
  /** Epoch milliseconds when the token should expire; omit for a non-expiring token. */
  expiresAt?: number
}

/** The owner-bound token API returned by {@link hasApiTokens}. */
export interface HasApiTokens {
  /** Issue a token for the bound owner, persisting it and returning the one-time plaintext. */
  createToken(options: HasApiTokensCreateOptions, seams?: CreateTokenSeams): NewAccessToken
  /** Every stored token belonging to the bound owner. */
  tokens(): PersonalAccessToken[]
  /** Whether any of the owner's tokens grants `ability` (wildcard `'*'` counts). */
  tokenCan(ability: string): boolean
}

/** Whether `token` belongs to `owner` (matching id and, when set, morph type). */
function ownedBy(token: PersonalAccessToken, owner: Tokenable): boolean {
  if (token.tokenableId !== owner.id) return false
  if (owner.type === undefined) return true
  return token.tokenableType === owner.type
}

/**
 * Bind the token API to a `store` and a tokenable `owner`. The Laravel Sanctum `HasApiTokens` trait
 * equivalent. Tokens issued via the returned object are stamped with the owner's id/type, and
 * {@link HasApiTokens.tokens} / {@link HasApiTokens.tokenCan} are scoped to that owner.
 */
export function hasApiTokens(store: TokenStore, owner: Tokenable): HasApiTokens {
  return {
    createToken(options: HasApiTokensCreateOptions, seams?: CreateTokenSeams): NewAccessToken {
      const base = {
        name: options.name,
        tokenableId: owner.id,
      } as Parameters<typeof createToken>[1]
      if (options.abilities !== undefined) base.abilities = options.abilities
      if (options.expiresAt !== undefined) base.expiresAt = options.expiresAt
      if (owner.type !== undefined) base.tokenableType = owner.type
      return createToken(store, base, seams)
    },
    tokens(): PersonalAccessToken[] {
      return store.all().filter((token) => ownedBy(token, owner))
    },
    tokenCan(ability: string): boolean {
      return store
        .all()
        .some(
          (token) =>
            ownedBy(token, owner) &&
            (token.abilities.includes(WILDCARD_ABILITY) || token.abilities.includes(ability)),
        )
    },
  }
}
