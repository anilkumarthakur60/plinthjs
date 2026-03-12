# @mason/scheduling

Mason's task scheduler — the `Illuminate\Console\Scheduling` equivalent. A five-field cron
expression parser/matcher, a fluent scheduled `Event`, and the `Schedule` registry that runs the
events due at a given instant.

Every time-aware method takes the reference `Date` explicitly, so scheduling is deterministic in
tests: there is no hidden wall-clock read.

## Usage

```ts
import { Schedule, Weekday } from '@mason/scheduling'

const schedule = new Schedule()

schedule.call(() => sendDigest(), 'digest').dailyAt('13:30')
schedule.command('backup:run', () => runBackup()).weeklyOn(Weekday.Sunday, '02:00')
schedule.call(() => pollQueue()).everyFiveMinutes()

// Drive it from a per-minute tick, passing the current instant in.
await schedule.run(new Date())

// Inspect what would fire without running it.
const due = schedule.dueEvents(new Date(Date.UTC(2026, 5, 4, 13, 30)))
```

### Cron expressions directly

```ts
import { CronExpression } from '@mason/scheduling'

const cron = new CronExpression('*/15 9-17 * * 1-5') // every 15 min, 9-5, weekdays
cron.isDue(new Date(Date.UTC(2026, 5, 4, 9, 15))) // true
cron.nextRunDate(new Date(Date.UTC(2026, 5, 4, 9, 1))) // 09:15
```

Supported field syntax: `*`, `*/step`, ranges `a-b`, lists `a,b,c`, and the combo `a-b/step`.
When both the day-of-month and day-of-week fields are restricted, a date matches if *either*
matches (the standard cron convention).

### Cadence helpers

`everyMinute`, `everyFiveMinutes`, `everyTenMinutes`, `everyThirtyMinutes`, `hourly`,
`hourlyAt(min)`, `daily`, `dailyAt('HH:MM')`, `weekly`, `weeklyOn(day, 'HH:MM')`, `monthly`,
and `cron(expr)` for an explicit expression.
