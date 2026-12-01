import { Brand, Empty } from "../components/workspace/ui";
import { WorkspaceLink } from "../components/workspace/navigation";

export default function NotFound() {
  return <div className="workspace-picker"><Brand /><main id="main"><Empty title="This page is not available." action={<WorkspaceLink href="/workspaces" className="button button-primary">Go to your workspace</WorkspaceLink>}>The address may be incorrect or the page may have moved.</Empty></main><WorkspaceLink href="/catalogue" className="text-button">Browse the catalogue</WorkspaceLink></div>;
}
