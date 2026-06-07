import { describe, expect, it } from 'vitest'

import { InMemoryFilesystem } from './filesystem'
import { createKernel } from './kernel'
import { MakeClassCommand } from './make-class-command'
import { BufferedOutput } from './output'

describe('MakeClassCommand', () => {
  it('generates a StudlyCase class file from the name argument', () => {
    const fs = new InMemoryFilesystem()
    const out = new BufferedOutput()
    const code = new MakeClassCommand()
      .usingFilesystem(fs)
      .bind({ arguments: { name: 'payment_gateway' }, options: { force: false } }, out)
      .handle()

    expect(code).toBe(0)
    expect(fs.paths()).toEqual(['src/PaymentGateway.ts'])
    expect(fs.get('src/PaymentGateway.ts')).toBe('export class PaymentGateway {\n  //\n}\n')
    expect(out.lines).toEqual(['Class [src/PaymentGateway.ts] created successfully.'])
  })

  it('refuses to overwrite an existing class without --force', () => {
    const fs = new InMemoryFilesystem({ 'src/Foo.ts': 'old' })
    const out = new BufferedOutput()
    const code = new MakeClassCommand()
      .usingFilesystem(fs)
      .bind({ arguments: { name: 'Foo' }, options: { force: false } }, out)
      .handle()

    expect(code).toBe(1)
    expect(fs.get('src/Foo.ts')).toBe('old')
    expect(out.lines).toEqual(['Class [src/Foo.ts] already exists.'])
  })

  it('runs through the kernel, binding the parsed signature', async () => {
    const fs = new InMemoryFilesystem()
    const out = new BufferedOutput()
    // Register a per-test subclass bound to the in-memory filesystem so the kernel-created
    // instance writes in memory rather than to disk.
    class InMemoryMakeClass extends MakeClassCommand {
      constructor() {
        super()
        this.usingFilesystem(fs)
      }
    }
    const kernel = createKernel([InMemoryMakeClass])

    const code = await kernel.call('make:class', ['Invoice'], out)
    expect(code).toBe(0)
    expect(fs.get('src/Invoice.ts')).toBe('export class Invoice {\n  //\n}\n')
  })

  it('overwrites through the kernel when --force is passed', async () => {
    const fs = new InMemoryFilesystem({ 'src/Invoice.ts': 'old' })
    const out = new BufferedOutput()
    class InMemoryMakeClass extends MakeClassCommand {
      constructor() {
        super()
        this.usingFilesystem(fs)
      }
    }
    const kernel = createKernel([InMemoryMakeClass])

    const code = await kernel.call('make:class', ['Invoice', '--force'], out)
    expect(code).toBe(0)
    expect(fs.get('src/Invoice.ts')).toBe('export class Invoice {\n  //\n}\n')
  })
})
