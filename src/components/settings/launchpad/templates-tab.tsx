"use client";

/**
 * Settings → Launchpad. The list half; `LaunchpadTemplateBuilder` is the editor.
 *
 * The list is shared with Settings → Onboarding (`onboarding/template-list.tsx`), because
 * they are the same operator task: maintaining a master template that live client records
 * have taken a copy of.
 */

import { useState } from "react";
import {
  useCreateLaunchpadTemplate,
  useDeleteLaunchpadTemplate,
  useDuplicateLaunchpadTemplate,
  useLaunchpadTemplates,
  useUpdateLaunchpadTemplate,
} from "@/hooks/use-launchpad";
import { TemplateList, type TemplateListItem } from "@/components/settings/onboarding/template-list";
import { LaunchpadTemplateBuilder } from "./template-builder";

export function LaunchpadTemplatesTab() {
  const [editing, setEditing] = useState<{ id: string; isNew: boolean } | null>(null);

  if (editing) {
    return (
      <LaunchpadTemplateBuilder
        templateId={editing.id}
        focusName={editing.isNew}
        onBack={() => setEditing(null)}
      />
    );
  }
  return <TemplatesList onEdit={(id, isNew = false) => setEditing({ id, isNew })} />;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function TemplatesList({ onEdit }: { onEdit: (id: string, isNew?: boolean) => void }) {
  // Archived templates are fetched too, for the Active / Archived switch.
  const { data, isPending } = useLaunchpadTemplates(true);
  const create = useCreateLaunchpadTemplate();
  const duplicate = useDuplicateLaunchpadTemplate();
  const update = useUpdateLaunchpadTemplate();
  const remove = useDeleteLaunchpadTemplate();

  const items: TemplateListItem[] = (data?.templates ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    isDefault: t.isDefault,
    isArchived: t.isArchived,
    meta: `${plural(t.moduleCount, "module")} · ${plural(t.itemCount, "requirement")} · ${plural(t.kitCount, "client")}`,
    inUse: t.kitCount,
  }));

  return (
    <TemplateList
      title="Templates"
      description="The checklist of what we need from a client. New clients get the default."
      noun="template"
      newLabel="New template"
      items={items}
      isPending={isPending}
      creating={create.isPending}
      onCreate={async () => {
        const { template } = await create.mutateAsync({ name: "Untitled Launchpad" });
        onEdit(template.id, true);
      }}
      onOpen={(id) => onEdit(id)}
      onDuplicate={(id) => duplicate.mutateAsync(id)}
      onMakeDefault={(id) => update.mutateAsync({ id, isDefault: true })}
      onRestore={(id) => update.mutateAsync({ id, isArchived: false })}
      onDelete={(id) => remove.mutateAsync(id)}
      inUseSentence={(item) => `${plural(item.inUse, "client")} ${item.inUse === 1 ? "uses" : "use"} it`}
    />
  );
}
