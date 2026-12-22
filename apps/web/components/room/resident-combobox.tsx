'use client';

import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export type ResidentOption = { id: string; name: string; sleeping: boolean };

/** 名前で絞り込める住人の選択欄。寝ている住人は一覧に出すが選べない */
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
  const term = (query ?? '').trim();
  const matches = options
    .filter((o) => o.name.includes(term))
    .sort((a, b) => Number(a.sleeping) - Number(b.sleeping) || a.name.localeCompare(b.name, 'ja-JP'));
  const awakeCount = matches.filter((o) => !o.sleeping).length;

  const show = () => {
    setActive(0);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  const choose = (option: ResidentOption | undefined) => {
    if (!option || option.sleeping) return;
    onChange(option.id);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // 日本語の変換を確定する Enter では選ばない
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) show();
      else if (awakeCount > 0) {
        const next = (active + (event.key === 'ArrowDown' ? 1 : -1) + awakeCount) % awakeCount;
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
        aria-activedescendant={open && active < awakeCount ? `${id}-${matches[active].id}` : undefined}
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
        className="w-full rounded-[10px] border border-black/10 bg-white/70 py-2 pl-3 pr-9 text-base disabled:opacity-60"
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
          className="desk-panel-scroll absolute inset-x-0 top-full z-20 mt-1 max-h-[200px] overflow-y-auto rounded-[10px] border border-black/10 bg-white p-1 shadow-[0_12px_24px_rgba(6,18,32,0.2)]"
        >
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-slate-600">見つかりません</li>}
          {matches.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-${option.id}`}
              role="option"
              aria-selected={option.id === value}
              aria-disabled={option.sleeping}
              onMouseEnter={() => {
                if (!option.sleeping) setActive(index);
              }}
              onClick={() => choose(option)}
              className={
                'flex items-center justify-between rounded-md px-3 py-1.5 text-base ' +
                (option.sleeping
                  ? 'cursor-not-allowed text-slate-400'
                  : index === active ? 'cursor-pointer bg-slate-200/70' : 'cursor-pointer')
              }
            >
              <span className="truncate">{option.name}</span>
              {option.sleeping && <span className="shrink-0 text-xs">就寝中</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
