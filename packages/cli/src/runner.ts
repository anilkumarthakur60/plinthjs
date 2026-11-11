import { createRequire } from 'node:module'
import path from 'node:path'

/** How to execute a console entry file. */
export type Runner =
  | { readonly kind: 'node'; readonly args: readonly string[] }
  | { readonly kind: 'tsx'; readonly args: readonly string[] }
  | { readonly kind: 'missing-tsx' }

/** Whether `tsx` can be resolved from `root`. */
export function hasTsx(root: string): boolean {
  try {
    createRequire(path.join(root, 'package.json')).resolve('tsx/package.json')
    return true
  } catch {
    return false
  }
}

/**
 * Choose how to run `entry`. TypeScript entries need `tsx` (the application's own source uses
 * `.js` import specifiers for `.ts` files, which Node alone does not remap); plain JavaScript
 * entries run directly on Node.
 */
export function chooseRunner(
  root: string,
  entry: string,
  tsxAvailable: boolean = hasTsx(root),
): Runner {
  const extension = path.extname(entry)
  if (extension === '.js' || extension === '.mjs' || extension === '.cjs') {
    return { kind: 'node', args: [entry] }
  }
  if (tsxAvailable) return { kind: 'tsx', args: ['--import', 'tsx', entry] }
  return { kind: 'missing-tsx' }
}
