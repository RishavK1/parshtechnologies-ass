"use client";

import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { confirmNavigation, navigationBlocks } from "./guard";
import { createContext, useContext, useEffect, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

const NavigationContext = createContext<{ pending: boolean; start: (path: string) => void; stalled: string } | null>(null);

export function WorkspaceNavigation({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [destination, setDestination] = useState("");
  const [stalled, setStalled] = useState("");
  useEffect(() => {
    if (!destination || destination === pathname) return;
    const timer = setTimeout(() => { setStalled(destination); setDestination(""); }, 15_000);
    return () => clearTimeout(timer);
  }, [destination, pathname]);
  return <NavigationContext.Provider value={{ pending: !!destination && destination !== pathname, start: path => { setStalled(""); setDestination(path); }, stalled }}>{children}</NavigationContext.Provider>;
}

export function useWorkspacePending() { return useContext(NavigationContext)?.pending ?? false; }
export function useWorkspaceStalled() { return useContext(NavigationContext)?.stalled ?? ""; }

export function WorkspaceLink(props: ComponentProps<typeof NextLink>) {
  const navigation = useContext(NavigationContext);
  const pathname = usePathname();
  const router = useRouter();
  return <NextLink {...props} onNavigate={event => {
    const href = typeof props.href === "string" ? props.href : props.href.pathname ?? "";
    const destination = new URL(href, location.href).pathname;
    if (destination !== pathname) {
      const blocks = navigationBlocks();
      if (blocks.length) {
        event.preventDefault();
        void confirmNavigation(blocks).then(accepted => {
          if (!accepted) return;
          props.onNavigate?.(event);
          navigation?.start(destination);
          const target = typeof props.href === "string" ? props.href : href;
          if (props.replace) router.replace(target, { scroll: props.scroll });
          else router.push(target, { scroll: props.scroll });
        });
        return;
      }
    }
    props.onNavigate?.(event);
    navigation?.start(destination);
  }} />;
}
