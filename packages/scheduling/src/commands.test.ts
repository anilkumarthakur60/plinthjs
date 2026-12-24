import { BufferedOutput, Kernel } from '@plinthjs/console'
import { describe, expect, it } from 'vitest'

import { scheduleCommands } from './commands'
import { Schedule } from './schedule'

describe('scheduleCommands', () => {
  it('lists the tasks and runs only the due ones', async () => {
    const ran: string[] = []
    const schedule = new Schedule()
    schedule.call(() => ran.push('now'), 'every-minute').everyMinute()
    schedule.call(() => ran.push('never'), 'leap-day').cron('0 0 30 2 *')
    const kernel = new Kernel().registerAll(scheduleCommands(() => schedule))
    const out = new BufferedOutput()

    expect(await kernel.run(['schedule', 'tick'], out)).toBe(0)
    expect(ran).toEqual(['now'])
    expect(out.lines).toEqual(['Ran 1 task.'])
  })

  it('tries one task by name', async () => {
    let ran = 0
    const schedule = new Schedule()
    schedule.call(() => (ran += 1), 'weekly report').weekly()
    const kernel = new Kernel().registerAll(scheduleCommands(() => schedule))
    const out = new BufferedOutput()
    expect(await kernel.run(['schedule', 'try', 'weekly', 'report'], out)).toBe(0)
    expect(ran).toBe(1)
    expect(await kernel.run(['schedule', 'try', 'nope'], out)).toBe(1)
  })

  it('exits with 1 when a task fails', async () => {
    const schedule = new Schedule()
    schedule
      .call(() => {
        throw new Error('broken')
      }, 'bad')
      .everyMinute()
    const kernel = new Kernel().registerAll(scheduleCommands(() => schedule))
    expect(await kernel.run(['schedule', 'tick'], new BufferedOutput())).toBe(1)
  })
})
