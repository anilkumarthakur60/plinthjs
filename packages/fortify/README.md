# @mason/fortify

Mason's headless authentication backend, the Laravel Fortify equivalent. A set of framework-agnostic
auth actions (register, log in, log out, reset, update password, update profile, confirm password)
built on the `@mason/auth` contracts and a small `UserRepository` / `Hasher` seam, plus RFC 6238
two-factor authentication (TOTP) with recovery codes. `Fortify` ties them together over one set of
injected dependencies. There are no routes or views: wire the actions into your own controllers.

## Install

```sh
npm install @mason/fortify
```

## Usage

```ts
import { Hasher } from '@mason/encryption'
import { ArrayUserRepository, Fortify, ValidationError } from '@mason/fortify'

const fortify = new Fortify({
  repository: new ArrayUserRepository(), // or your own UserRepository
  hasher: new Hasher(), // anything with make(value) and check(value, hashed)
})

const user = await fortify.createNewUser().handle({
  name: 'Ada',
  email: 'ada@example.com',
  password: 'secret',
}) // the password is stored hashed

const signedIn = await fortify.attemptToAuthenticate().handle({
  email: 'ada@example.com',
  password: 'secret',
}) // the FortifyUser, or null on bad credentials

try {
  await fortify.createNewUser().handle({ email: 'missing-fields@example.com' })
} catch (error) {
  if (error instanceof ValidationError) error.errors // { name: [...], password: [...] }
}
```

## Actions

Each action is also exported as a class you can construct directly.

| Action                           | `handle(...)`                                              |
| -------------------------------- | ---------------------------------------------------------- |
| `createNewUser()`                | `(input)`: requires `name`, `email`, `password`            |
| `attemptToAuthenticate()`        | `(input)`: `email` + `password`, returns user or `null`    |
| `logoutUser()`                   | `(guard)`: logs out a `@mason/auth` `StatefulGuard`        |
| `updateUserPassword()`           | `(user, { current_password, password })`                   |
| `updateUserProfileInformation()` | `(user, { name, email, ... })`                             |
| `confirmPassword()`              | `(user, { password })`: returns a boolean                  |
| `resetUserPassword()`            | `({ email, token, password })`: returns a `PasswordStatus` |

`resetUserPassword()` needs a `passwordBroker` (a `@mason/auth` `PasswordBroker`) in the
`Fortify` options and throws without one. A wrong `current_password` raises a `ValidationError`.

## Two-factor authentication

```ts
const twoFactor = fortify.twoFactor()

const secret = await twoFactor.enable(user) // pending, not yet active
const url = twoFactor.getProvider().qrCodeUrl('Mason', 'ada@example.com', secret)
// otpauth://totp/Mason:ada%40example.com?secret=...  (render as a QR code)

const confirmed = await twoFactor.confirm(user, codeFromApp) // null if the code is wrong
confirmed?.recoveryCodes // plaintext codes to show once; only hashes are stored

twoFactor.isEnabled(user) // true
await twoFactor.challenge(user, codeOrRecoveryCode) // a used recovery code is replaced
await twoFactor.disable(user)
```

Pass `twoFactorProvider`, `now` or `recoveryCodeCount` to `Fortify` to customize the flow.

## TOTP building blocks

```ts
import { generateRecoveryCodes, TwoFactorAuthenticationProvider } from '@mason/fortify'

const totp = new TwoFactorAuthenticationProvider({ digits: 6, period: 30, now: () => Date.now() })
const key = totp.generateSecretKey() // base32
totp.getCurrentOtp(key) // '492039'
totp.verify(key, '492039') // allows one step of clock drift by default

generateRecoveryCodes({ count: 8 }) // ['XXXXXXXX-XXXXXXXX', ...]
```

`base32Encode`, `base32Decode` and `replaceRecoveryCode` are exported as well.
