"use client";

import NextLink from "next/link";
import { formatUrl } from "next/dist/shared/lib/router/utils/format-url";
import { usePathname, useRouter } from "next/navigation";
import { confirmNavigation, navigationBlocks } from "./guard";
import { createContext, useContext, useEffect, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

const NavigationContext = createContext<{ pending: boolean; start: (path: string) => void; stalled: string } | null>(null);

export function WorkspaceNavigation({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [destination, setDestination] = useState<{ from: string; path: string; target: string } | null>(null);
  const [stalled, setStalled] = useState<{ from: string; target: string } | null>(null);
  useEffect(() => {
    if (!destination) return;
    // Arrival, redirects and unrelated history navigation all finish this intent.
    if (destination.path === pathname || destination.from !== pathname) { setDestination(null); return; }
    const timer = setTimeout(() => { setStalled({ from: destination.from, target: destination.target }); setDestination(null); }, 15_000);
    return () => clearTimeout(timer);
  }, [destination, pathname]);
  useEffect(() => { setStalled(null); }, [pathname]);
  return <NavigationContext.Provider value={{
    pending: !!destination && destination.from === pathname && destination.path !== pathname,
    start: target => { setStalled(null); setDestination({ from: pathname, path: new URL(target, location.href).pathname, target }); },
    stalled: stalled?.from === pathname ? stalled.target : "",
  }}>{children}</NavigationContext.Provider>;
}

export function useWorkspacePending() { return useContext(NavigationContext)?.pending ?? false; }
export function useWorkspaceStalled() { return useContext(NavigationContext)?.stalled ?? ""; }

export function WorkspaceLink(props: ComponentProps<typeof NextLink>) {
  const navigation = useContext(NavigationContext);
  const pathname = usePathname();
  const router = useRouter();
  return <NextLink {...props} onNavigate={event => {
    const href = typeof props.href === "string" ? props.href : formatUrl(props.href);
    const destination = new URL(href, location.href).pathname;
    const notifyCaller = () => {
      let cancelled = false;
      props.onNavigate?.({ preventDefault: () => { cancelled = true; event.preventDefault(); } });
      return !cancelled;
    };
    if (destination !== pathname) {
      const blocks = navigationBlocks();
      if (blocks.length) {
        event.preventDefault();
        void confirmNavigation(blocks).then(accepted => {
          if (!accepted || location.pathname !== pathname || !notifyCaller()) return;
          navigation?.start(href);
          if (props.replace) router.replace(href, { scroll: props.scroll });
          else router.push(href, { scroll: props.scroll });
        });
        return;
      }
    }
    if (notifyCaller()) navigation?.start(href);
  }} />;
}
