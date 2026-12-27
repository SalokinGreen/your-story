import type { ReactNode } from "react";

/**
 * Two columns side by side when Settings has the width for them, one stacked
 * column otherwise. It measures the Settings body (the `@container` in
 * APIKeysModal), not the window, because the sidebar takes part of the window.
 * Stacked, the columns read in source order.
 */
export function SettingsColumns({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start @4xl:gap-8 @4xl:*:flex-1 @4xl:*:min-w-0">
      {children}
    </div>
  );
}

/** `sticky` keeps a short column in view while the other one scrolls. */
export function SettingsColumn({
  children,
  sticky = false,
}: {
  children: ReactNode;
  sticky?: boolean;
}) {
  return (
    <div className={`space-y-6 ${sticky ? "@4xl:sticky @4xl:top-0" : ""}`}>
      {children}
    </div>
  );
}
