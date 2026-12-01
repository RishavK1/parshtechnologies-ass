"use client";

import { Brand, Empty } from "../components/workspace/ui";
import { WorkspaceLink } from "../components/workspace/navigation";

export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return <div className="workspace-picker"><Brand /><main id="main"><Empty title="This page could not be displayed." action={<button type="button" className="button button-primary" onClick={retry}>Try again</button>}>Try loading the page again. If you were submitting a payment or another change, check the record before repeating that action.</Empty></main><WorkspaceLink href="/workspaces" className="text-button">Return to your workspace</WorkspaceLink></div>;
}
