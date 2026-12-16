'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Field, SaveBar, inputClass, type SaveStatus } from '../../components/ui/form';
import { SettingsSection } from '../../components/ui/settings-section';
import { Switch } from '../../components/ui/switch';
import { Button } from '../../components/ui/button';

/**
 * Dev preview only: a settings section built from the real form primitives,
 * with local state and a fake save (nothing leaves the page).
 */
export function SampleForm() {
  const [ping, setPing] = useState(true);
  const [dm, setDm] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<SaveStatus>('idle');

  function save(): void {
    setPending(true);
    setStatus('idle');
    setTimeout(() => {
      setPending(false);
      setStatus('saved');
    }, 600);
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsSection
        title="Welcome messages"
        description="Greet new members in a channel when they join the pond."
      >
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Channel" hint="Where the welcome is posted.">
              <select className={inputClass} defaultValue="welcome">
                <option value="welcome"># welcome</option>
                <option value="general"># general</option>
                <option value="lily-pad"># lily-pad</option>
              </select>
            </Field>
            <Field label="Embed colour" hint="A hex colour, like #5fcf86.">
              <input className={inputClass} defaultValue="#5fcf86" />
            </Field>
          </div>
          <Field label="Message" hint="{user} is replaced with a mention of the new member.">
            <textarea
              className={`${inputClass} min-h-24 resize-y`}
              defaultValue="Welcome to Ribbit Retreat, {user}! Grab a lily pad and say hi."
            />
          </Field>
          <Field label="Search placeholder">
            <input className={inputClass} placeholder="Type to search…" />
          </Field>

          <div className="flex flex-col divide-y divide-[var(--color-line-soft)] rounded-lg border border-[var(--color-line)]">
            <ToggleRow
              title="Ping the new member"
              description="Mentions them in the welcome so they get a notification."
              checked={ping}
              onChange={setPing}
            />
            <ToggleRow
              title="Send a DM too"
              description="Also sends the message privately."
              checked={dm}
              onChange={setDm}
            />
            <ToggleRow
              title="Disabled option"
              description="How a switch looks when it can't be changed."
              checked={false}
              onChange={() => undefined}
              disabled
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line-soft)] pt-4">
            <SaveBar pending={pending} status={status} onSave={save} />
            <div className="flex gap-2">
              <Button variant="secondary" size="sm">
                <Plus className="h-4 w-4" /> Add field
              </Button>
              <Button variant="danger" size="sm">
                <Trash2 className="h-4 w-4" /> Reset
              </Button>
            </div>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Advanced"
        description="A collapsed section, as it looks before it is opened."
        defaultOpen={false}
      >
        <p className="text-sm text-[var(--color-fg-muted)]">Nothing to see here.</p>
      </SettingsSection>
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--color-fg)]">{title}</p>
        <p className="text-sm text-[var(--color-fg-muted)]">{description}</p>
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} label={title} />
    </div>
  );
}
