import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Spinner } from '@client/components/ui/spinner';
import { Field } from './parts';

export interface SearchHit {
  symbol: string;
  name: string;
  asset_type: 'stock' | 'etf' | 'crypto';
  provider_id: string;
  exchange?: string;
  currency: string;
}

/** Debounced ticker / coin search against /api/portfolio/search. */
export function SymbolSearch({
  type,
  label,
  placeholder,
  help,
  onPick,
  disabled = false,
}: {
  type: 'stock' | 'etf' | 'crypto';
  label: string;
  placeholder: string;
  help?: string;
  onPick: (hit: SearchHit) => void;
  disabled?: boolean;
}) {
  const inputId = useId();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const q = query.trim();
    setError(null);
    setResults([]);
    setActiveIndex(-1);
    setSearched(false);
    if (q.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ results: SearchHit[] }>(
          `/api/portfolio/search?q=${encodeURIComponent(q)}&type=${type}`,
        );
        if (!cancelled) {
          setResults(res.results);
          setSearched(true);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setError('Could not search symbols. Try again or enter the details below.');
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, type, retry]);

  const showList = expanded && query.trim().length >= 2 && results.length > 0;
  useEffect(() => {
    const list = listRef.current;
    const option = list?.children[activeIndex] as HTMLElement | undefined;
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [activeIndex]);

  function pick(hit: SearchHit) {
    onPick(hit);
    setQuery('');
    setResults([]);
    setExpanded(false);
  }

  return (
    <Field label={label} htmlFor={inputId} help={help}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <Input
          id={inputId}
          name="asset_search"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={query}
          onFocus={() => setExpanded(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setResults([]);
            setActiveIndex(-1);
            setSearched(false);
            setError(null);
            setSearching(e.target.value.trim().length >= 2);
            setExpanded(true);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              if (showList) pick(results[activeIndex < 0 ? 0 : activeIndex]);
            } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
              event.preventDefault();
              setExpanded(true);
              setActiveIndex((index) => event.key === 'ArrowDown' ? (index + 1) % results.length : (index <= 0 ? results.length : index) - 1);
            } else if (event.key === 'Escape' && expanded && query.trim().length >= 2) {
              event.preventDefault();
              event.stopPropagation();
              setExpanded(false);
              setActiveIndex(-1);
            }
          }}
          placeholder={placeholder}
          className="pl-9"
        />
      </div>
      {error && (
        <div className="flex items-center gap-2 text-caption" role="status" style={{ color: 'var(--text-secondary)' }}>
          <span>{error}</span>
          <Button type="button" disabled={disabled} className="min-h-11 shrink-0 px-2 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => setRetry((n) => n + 1)}>Retry</Button>
        </div>
      )}
      <p role="status" aria-live="polite" className={searching || (searched && !results.length) ? 'flex items-center gap-1.5 text-caption' : 'sr-only'} style={{ color: 'var(--text-muted)' }}>
        {searching ? (
          <>
            <Spinner className="h-3.5 w-3.5" />
            <span>Searching…</span>
          </>
        ) : searched && !results.length ? `No matching ${type === 'crypto' ? 'coins' : 'assets'} found. Try another name or enter the details manually.` : searched ? `${results.length} ${results.length === 1 ? 'result' : 'results'} found. Use the arrow keys to choose.` : ''}
      </p>
      {showList && (
        <div ref={listRef} id={listId} role="listbox" aria-label={label} className="divider-list relative max-h-56 overflow-y-auto rounded-2xl" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          {results.map((hit, index) => (
            <Button
              key={`${hit.asset_type}:${hit.provider_id}:${hit.exchange || ''}:${index}`}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={activeIndex === index}
              tabIndex={-1}
              disabled={disabled}
              onClick={() => pick(hit)}
              className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors duration-150 [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
              style={{ backgroundColor: activeIndex === index ? 'var(--bg-hover)' : undefined }}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold">{hit.symbol}</span>
                <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                  {hit.name}
                </span>
              </span>
              <span className="shrink-0 text-caption" style={{ color: 'var(--text-muted)' }}>
                {hit.exchange || hit.currency}
              </span>
            </Button>
          ))}
        </div>
      )}
    </Field>
  );
}
