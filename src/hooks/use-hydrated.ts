"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False on the server and while this component is hydrating; true once it has, and true straight
 * away for anything mounted later on the client. React re-renders the component with `true` as
 * soon as hydration is done.
 *
 * Use it for a value the browser may already hold that the server could not. The case that needed
 * it: React hydrates a server-rendered <Suspense> boundary in a later pass than the shell around
 * it. By then the shell's `useAccount()` may have answered, and React Query hands the hydrating
 * component the cached account, so it renders permission-gated elements the server never sent:
 * React error #418 (args: HTML) on /app/docs in CI (§441). Render the server's answer while hydrating,
 * then the browser's.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
