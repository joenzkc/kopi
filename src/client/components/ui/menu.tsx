import type { ReactElement, ReactNode } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Check } from 'lucide-react';
import { cn } from '@client/lib/utils';

export type MenuEntry =
  | {
      type?: 'item';
      label: ReactNode;
      icon?: ReactNode;
      hint?: ReactNode;
      onSelect: () => void;
      destructive?: boolean;
      disabled?: boolean;
    }
  | { type: 'separator' }
  | { type: 'label'; label: string };

export interface MenuProps {
  /** The trigger element (a <button>), rendered via Base UI's `render` prop so it keeps its own styles. */
  trigger: ReactElement;
  items: MenuEntry[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
}

type ActionItem = Extract<MenuEntry, { type?: 'item' }>;

function renderActionItem(item: ActionItem, key: string) {
  return (
    <BaseMenu.Item
      key={key}
      disabled={item.disabled}
      onClick={item.onSelect}
      className={cn('popover-item', item.destructive && 'popover-item-destructive')}
    >
      {item.icon && <span className="flex h-5 w-5 shrink-0 items-center justify-center [&_svg]:h-4 [&_svg]:w-4">{item.icon}</span>}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.hint != null && (
        <span className="shrink-0 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {item.hint}
        </span>
      )}
    </BaseMenu.Item>
  );
}

/** Action menu (e.g. "Add ▾"). Opens from its trigger with a short ease-out scale/fade. */
export function Menu({ trigger, items, align = 'end', side = 'bottom' }: MenuProps) {
  // Group labeled sections so GroupLabel properly wraps its following items in role="group".
  const sections: Array<{ type: 'separator' } | { type: 'item'; item: ActionItem } | { type: 'group'; label: string; items: ActionItem[] }> = [];
  for (const entry of items) {
    if (entry.type === 'separator') {
      sections.push({ type: 'separator' });
    } else if (entry.type === 'label') {
      sections.push({ type: 'group', label: entry.label, items: [] });
    } else {
      const last = sections[sections.length - 1];
      if (last && last.type === 'group') last.items.push(entry);
      else sections.push({ type: 'item', item: entry });
    }
  }

  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger data-slot="menu-trigger" render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="pointer-events-auto z-[200] outline-none" sideOffset={6} align={align} side={side}>
          <BaseMenu.Popup data-slot="menu-popup" className="popover-surface min-w-[12rem] max-w-[calc(100vw-2rem)] p-1.5">
            {sections.map((section, i) => {
              if (section.type === 'separator') {
                return <BaseMenu.Separator key={`sep-${i}`} className="mx-2 my-1.5 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />;
              }
              if (section.type === 'group') {
                return (
                  <BaseMenu.Group key={`grp-${section.label}-${i}`}>
                    <BaseMenu.GroupLabel className="px-3 pb-1 pt-2 text-caption" style={{ color: 'var(--text-muted)' }}>
                      {section.label}
                    </BaseMenu.GroupLabel>
                    {section.items.map((item, j) => renderActionItem(item, `grp-${i}-${j}`))}
                  </BaseMenu.Group>
                );
              }
              return renderActionItem(section.item, `item-${i}`);
            })}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export interface MenuChoice<V extends string> {
  value: V;
  label: ReactNode;
  hint?: ReactNode;
}

/** Single-choice menu (e.g. a filter). Shows a check next to the active choice. */
export function ChoiceMenu<V extends string>({
  trigger,
  value,
  onValueChange,
  choices,
  title,
  align = 'end',
  side = 'bottom',
}: {
  trigger: ReactElement;
  value: V;
  onValueChange: (value: V) => void;
  choices: MenuChoice<V>[];
  title?: string;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
}) {
  const radioGroup = (
    <BaseMenu.RadioGroup value={value} onValueChange={(v) => onValueChange(v as V)}>
      {choices.map((c) => (
        <BaseMenu.RadioItem key={c.value} value={c.value} closeOnClick className="popover-item">
          <span className="min-w-0 flex-1 truncate">{c.label}</span>
          {c.hint != null && (
            <span className="shrink-0 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {c.hint}
            </span>
          )}
          <span className="flex w-4 shrink-0 justify-center">
            <BaseMenu.RadioItemIndicator>
              <Check className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
            </BaseMenu.RadioItemIndicator>
          </span>
        </BaseMenu.RadioItem>
      ))}
    </BaseMenu.RadioGroup>
  );

  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger data-slot="choice-menu-trigger" render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="pointer-events-auto z-[200] outline-none" sideOffset={6} align={align} side={side}>
          <BaseMenu.Popup data-slot="choice-menu-popup" className="popover-surface min-w-[12rem] max-w-[calc(100vw-2rem)] p-1.5">
            {title ? (
              <BaseMenu.Group>
                <BaseMenu.GroupLabel className="px-3 pb-1 pt-2 text-caption" style={{ color: 'var(--text-muted)' }}>
                  {title}
                </BaseMenu.GroupLabel>
                {radioGroup}
              </BaseMenu.Group>
            ) : (
              radioGroup
            )}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
