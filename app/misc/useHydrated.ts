import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// During hydration React uses the same snapshot as the server. Later mounts
// can read browser-only settings immediately, without a second render.
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
