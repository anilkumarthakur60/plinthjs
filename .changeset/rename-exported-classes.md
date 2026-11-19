---
'@plinthjs/inspector': patch
'@plinthjs/monitor': patch
'@plinthjs/accounts': patch
'@plinthjs/oauth-client': patch
'@plinthjs/cluster': patch
'@plinthjs/search': patch
'@plinthjs/repl': patch
'@plinthjs/websockets': patch
'@plinthjs/support': patch
'@plinthjs/feature-flags': patch
'@plinthjs/orm': patch
---

Rename the exported classes and helpers that still carried the names of other frameworks' products, so every export is named for what it does. Breaking for anyone importing the old names:

- `@plinthjs/inspector`: `Telescope` is now `Inspector`, `TelescopeOptions` is `InspectorOptions`, `makeTelescope` is `makeInspector`.
- `@plinthjs/monitor`: `Pulse` is now `Monitor`, and `PulseEntry`, `PulseStore`, `ArrayPulseStore`, `PulseType`, `PulseOptions` and `makePulse` follow (`MonitorEntry`, `MonitorStore`, `ArrayMonitorStore`, `MonitorType`, `MonitorOptions`, `makeMonitor`).
- `@plinthjs/accounts`: `Fortify` is now `Accounts`, `FortifyUser` is `AccountUser`, `FortifyOptions` is `AccountsOptions`.
- `@plinthjs/oauth-client`: `Socialite` is now `OAuthClient`, with `OAuthUser`, `OAuthUserAttributes`, `OAuthUserToken`, `OAuthClientOptions` and `OAuthClientManager`.
- `@plinthjs/cluster`: `OctaneWorker`, `OctaneServer`, `OctaneContext` and related names are now `ClusterWorker`, `ClusterServer`, `ClusterContext` and so on.
- `@plinthjs/search`: `ScoutManager`, `ScoutKey` and `getScoutKey` are now `SearchManager`, `SearchKey` and `getSearchKey`.
- `@plinthjs/repl`: `Tinker`, `TinkerContext` and `TinkerOptions` are now `Repl`, `ReplContext` and `ReplOptions`.
- `@plinthjs/websockets`: `ReverbServer` is now `WebSocketServer` (the old `WebSocketServer` alias is removed) and `ReverbServerOptions` is `WebSocketServerOptions`.
- `@plinthjs/support` and `@plinthjs/feature-flags`: `Lottery` is now `Chance`.
- `@plinthjs/orm`: `EloquentBuilder` is now `ModelBuilder`.
