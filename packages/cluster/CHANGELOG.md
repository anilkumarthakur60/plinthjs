# @plinthjs/cluster

## 0.1.3

### Patch Changes

- 9116436: Rename the exported classes and helpers that still carried the names of other frameworks' products, so every export is named for what it does. Breaking for anyone importing the old names:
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

- Updated dependencies [9116436]
  - @plinthjs/support@0.1.3
  - @plinthjs/core@0.1.3
  - @plinthjs/http@0.1.3

## 0.1.2

### Patch Changes

- 8c96453: Remove the remaining framework references and em dashes from the READMEs, package descriptions, and comments, and document how to connect the ORM to a database.
- Updated dependencies [8c96453]
  - @plinthjs/core@0.1.2
  - @plinthjs/http@0.1.2
  - @plinthjs/support@0.1.2

## 0.1.1

### Patch Changes

- 789c863: Rename twelve packages to descriptive names (api-tokens, oauth-server, oauth-client, accounts, queue-supervisor, inspector, monitor, websockets, cluster, feature-flags, search, repl), point create-plinthjs-app at them, and generalize the docs and comments.
- Updated dependencies [789c863]
  - @plinthjs/core@0.1.1
  - @plinthjs/http@0.1.1
  - @plinthjs/support@0.1.1
