"use client";

import { Empty } from "../../components/workspace/ui";

export default function WorkspaceError({ retry }: { error: unknown; retry: () => void }) {
  return <Empty title="This workspace view could not be displayed." action={<button type="button" className="button button-primary" onClick={retry}>Try again</button>}>Your saved records have not been cleared. Check the existing record before repeating a payment, upload or status change.</Empty>;
}
