# Architecture Decision Records

Every foundational bet and major decision in Plinth is recorded here as an ADR. Over a
multi-year build, the rationale matters as much as the decision. New decisions get a new
numbered file (copy [`0000-template.md`](0000-template.md)); superseded ADRs are marked, not
deleted.

| ADR                                               | Title                                                                                | Status                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------- |
| [0001](0001-nestjs-as-runtime.md)                 | Build on NestJS as the runtime                                                       | Accepted               |
| [0002](0002-eloquent-on-typeorm.md)               | Eloquent on TypeORM (active-record mode)                                             | Accepted               |
| [0003](0003-explicit-async-relationships.md)      | Relationships are explicit and async                                                 | Accepted               |
| [0004](0004-build-full-stack-rendering.md)        | Build the full-stack rendering layer                                                 | Accepted               |
| [0005](0005-ship-both-facades-and-di.md)          | Ship both facades and DI                                                             | Accepted               |
| [0006](0006-codename-plinth.md)                    | Working codename `Plinth` / scope `@plinthjs/*`                                       | Accepted (provisional) |
| [0007](0007-relationship-api-shape.md)            | Relationship API shape (`static relations` registry + reserved loaded-data property) | Accepted               |
| [0008](0008-eslint-prettier-strict-typescript.md) | ESLint + Prettier with maximal-strict TypeScript                                     | Accepted               |

ADRs 0001–0005 capture the five foundational bets from Part I of the master roadmap. 0006
records the codename. 0007 records the relationship-API decision validated by the `@plinthjs/orm`
prototype (per ADR-0003). 0008 records the move from Biome to ESLint + Prettier and the
maximal-strict TypeScript configuration.
