import { requestConfirmation } from "./confirmation";
import type { ConfirmationOptions } from "./confirmation";

export type NavigationBlock = { message: string; hard?: boolean };
export type NavigationCheck = { blocks: NavigationBlock[] };
export function addNavigationBlock(event: Event, block: NavigationBlock) {
  const detail = (event as CustomEvent<NavigationCheck>).detail;
  if (detail?.blocks) detail.blocks.push(block);
  else event.preventDefault();
}
export function navigationBlocks() {
  const event = new CustomEvent<NavigationCheck>("pt:before-navigate", { cancelable: true, detail: { blocks: [] } });
  window.dispatchEvent(event);
  if (event.defaultPrevented) event.detail.blocks.push({ message: "Wait for the current action to finish before leaving this view.", hard: true });
  return event.detail.blocks;
}
export async function confirmNavigation(blocks: NavigationBlock[], options?: ConfirmationOptions) {
  const hard = blocks.find(block => block.hard);
  if (hard) {
    await requestConfirmation({ title: "Finish the current action first", description: hard.message, confirmLabel: "Stay here", informational: true });
    return false;
  }
  if (!blocks.length && !options) return true;
  return requestConfirmation(options ?? { title: "Discard unsaved changes?", description: [...new Set(blocks.map(block => block.message))].join(" "), cancelLabel: "Keep editing", confirmLabel: "Discard changes" });
}
export function requestNavigation(options?: ConfirmationOptions) { return confirmNavigation(navigationBlocks(), options); }
