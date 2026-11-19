# @plinthjs/cluster

## 0.1.3

### Patch Changes

- 9116436: Rename the exported classes and helpers that carried the names of other products to descriptive names: `Inspector`, `Monitor`, `Accounts`, `OAuthClient`, `ClusterServer` and `ClusterWorker`, `SearchManager`, `Repl`, `WebSocketServer`, `Chance` and `ModelBuilder` (with their option and type names). Breaking for anyone importing the old names.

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
