import { describe, expect, it } from 'vitest'
import {
  Arr,
  blank,
  Collection,
  Conditionable,
  collect,
  dataGet,
  dataSet,
  filled,
  Macroable,
  Num,
  Pipeline,
  Str,
  Tappable,
  tap,
  VERSION,
  value,
} from './index'

describe('@mason/support barrel', () => {
  it('exposes a version string', () => {
    expect(VERSION).toBeTypeOf('string')
  })

  it('re-exports the public surface', () => {
    const surface = [
      value,
      tap,
      blank,
      filled,
      dataGet,
      dataSet,
      Arr,
      Str,
      Num,
      Collection,
      collect,
      Pipeline,
      Tappable,
      Conditionable,
      Macroable,
    ]
    for (const member of surface) {
      expect(member).toBeDefined()
    }
  })
})
