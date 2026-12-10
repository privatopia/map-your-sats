import type { LiquidPrimitives } from '../../../Core/Liquid/primitives';

/**
 * The module that implements `LiquidPrimitives` on a Liquid library. It is loaded on demand, the
 * first time a workspace needs Liquid, so users without Liquid never download it. Until the
 * module exists in the build the glob is empty and Liquid support reports itself as not
 * installed; nothing ever stands in for it in the app.
 *
 * Contract for the implementation: `src/Core/Liquid/liquidPrimitivesImplementation.ts` exports
 * `loadLiquidPrimitives(): Promise<LiquidPrimitives>`, which loads its library (WASM included)
 * and resolves once every operation is synchronous.
 */
const implementations = import.meta.glob<{
  loadLiquidPrimitives: () => Promise<LiquidPrimitives>;
}>('../../../Core/Liquid/liquidPrimitivesImplementation.ts');

export type LiquidSupport =
  | { status: 'ready'; primitives: LiquidPrimitives }
  | { status: 'not-installed' }
  | { status: 'failed' };

let pending: Promise<LiquidSupport> | undefined;

/** Load the Liquid primitives once per page; a failed load may be tried again. */
export function loadLiquidSupport(): Promise<LiquidSupport> {
  pending ??= (async (): Promise<LiquidSupport> => {
    const load = Object.values(implementations)[0];
    if (!load) return { status: 'not-installed' };
    try {
      const module = await load();
      return { status: 'ready', primitives: await module.loadLiquidPrimitives() };
    } catch {
      pending = undefined;
      return { status: 'failed' };
    }
  })();
  return pending;
}
