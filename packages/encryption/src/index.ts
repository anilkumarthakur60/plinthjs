/**
 * @plinthjs/encryption — authenticated encryption and password hashing over `node:crypto`.
 *
 * The Laravel `Illuminate\Encryption` + `Illuminate\Hashing` equivalent, with zero native
 * dependencies: {@link Encrypter} uses AES-256-GCM, and {@link Hasher} uses scrypt (a built-in,
 * memory-hard KDF standing in for bcrypt/argon2, which are native deps).
 */
export const VERSION = '0.1.0'

export { DecryptionError, Encrypter, InvalidKeyError } from './encrypter'
export { Hasher, type HashOptions, InvalidHashError } from './hasher'
