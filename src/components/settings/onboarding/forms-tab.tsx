"use client";

import { useState } from "react";
import {
  useOnboardingForms,
  useCreateOnboardingForm,
  useDuplicateOnboardingForm,
  useDeleteOnboardingForm,
  useUpdateOnboardingForm,
} from "@/hooks/use-onboarding-forms";
import { OnboardingFormBuilder } from "./form-builder";
import { TemplateList, type TemplateListItem } from "./template-list";

export function OnboardingFormsTab() {
  const [editing, setEditing] = useState<{ id: string; isNew: boolean } | null>(null);

  if (editing) {
    return (
      <OnboardingFormBuilder
        formId={editing.id}
        focusName={editing.isNew}
        onBack={() => setEditing(null)}
      />
    );
  }
  return <FormsList onEdit={(id, isNew = false) => setEditing({ id, isNew })} />;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function FormsList({ onEdit }: { onEdit: (id: string, isNew?: boolean) => void }) {
  // Archived forms are fetched too, for the Active / Archived switch.
  const { data, isPending } = useOnboardingForms(true);
  const create = useCreateOnboardingForm();
  const duplicate = useDuplicateOnboardingForm();
  const update = useUpdateOnboardingForm();
  const remove = useDeleteOnboardingForm();

  const items: TemplateListItem[] = (data?.forms ?? []).map((form) => ({
    id: form.id,
    name: form.name,
    description: form.description,
    isDefault: form.isDefault,
    isArchived: form.isArchived,
    meta: `${plural(form.stepCount, "step")} · ${plural(form.linkCount, "link")} sent`,
    inUse: form.linkCount,
  }));

  return (
    <TemplateList
      title="Forms"
      description="New onboarding links use the default form unless you pick another."
      noun="form"
      newLabel="New form"
      items={items}
      isPending={isPending}
      creating={create.isPending}
      onCreate={async () => {
        const { form } = await create.mutateAsync({ name: "Untitled form" });
        onEdit(form.id, true);
      }}
      onOpen={(id) => onEdit(id)}
      onDuplicate={(id) => duplicate.mutateAsync(id)}
      onMakeDefault={(id) => update.mutateAsync({ id, isDefault: true })}
      onRestore={(id) => update.mutateAsync({ id, isArchived: false })}
      onDelete={(id) => remove.mutateAsync(id)}
      inUseSentence={(item) => `It has ${plural(item.inUse, "onboarding link")}`}
    />
  );
}
