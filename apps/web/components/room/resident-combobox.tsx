'use client';

import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { compareResidentName, matchesResidentName } from '@repo/shared/logic/resident-name';

export type ResidentOption = { id: string; name: string; yomigana?: string | null };

/** 名前かよみがなで絞り込める住人の選択欄 */
export function ResidentCombobox({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: ResidentOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  /** 入力中の文字。null なら、選んだ住人の名前を表示する */
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const selectedName = options.find((o) => o.id === value)?.name ?? '';
  const matches = options
    .filter((o) => matchesResidentName(o, query ?? ''))
    .sort(compareResidentName);

  const show = () => {
    setActive(0);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  const choose = (option: ResidentOption | undefined) => {
    if (!option) return;
    onChange(option.id);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // 日本語の変換を確定する Enter では選ばない
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) show();
      else if (matches.length > 0) {
        const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
        setActive(next);
        document.getElementById(`${id}-${matches[next].id}`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation();
      close();
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && active < matches.length ? `${id}-${matches[active].id}` : undefined}
        value={query ?? selectedName}
        placeholder={label}
        disabled={disabled}
        autoComplete="off"
        onFocus={(event) => {
          event.target.select();
          show();
        }}
        onClick={() => {
          if (!open) show();
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          if (value) onChange(null);
          show();
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
        className="w-full rounded-[10px] border border-black/10 bg-white/70 py-2 pl-3 pr-9 text-base text-slate-700 placeholder:text-slate-500 disabled:opacity-60"
      />
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
        aria-hidden="true"
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          // 一覧を押しても入力欄のフォーカスを外さない（外れると、選ぶ前に閉じる）
          onMouseDown={(event) => event.preventDefault()}
          className="desk-panel-scroll absolute inset-x-0 top-full z-20 mt-1 max-h-[200px] overflow-y-auto rounded-[10px] border border-black/10 bg-white p-1 text-slate-700 shadow-[0_12px_24px_rgba(6,18,32,0.2)]"
        >
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-slate-600">見つかりません</li>}
          {matches.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-${option.id}`}
              role="option"
              aria-selected={option.id === value}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option)}
              className={
                'cursor-pointer truncate rounded-md px-3 py-1.5 text-base ' + (index === active ? 'bg-slate-200/70' : '')
              }
            >
              {option.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
