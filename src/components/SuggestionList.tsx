import { useEffect } from "react";

export type SuggestionListItem = {
  id: string;
  name: string;
  detail?: string;
  color?: string | null;
  shortcut?: string;
};

type SuggestionListProps = {
  id: string;
  label: string;
  items: readonly SuggestionListItem[];
  activeIndex: number;
  onActivate: (index: number) => void;
  onChoose: (index: number) => void;
};

export function SuggestionList({ id, label, items, activeIndex, onActivate, onChoose }: SuggestionListProps) {
  useEffect(() => {
    document.getElementById(`${id}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, id, items.length]);

  return (
    <div className="capture-suggestions-popover">
      <ul className="capture-suggestions-list" id={id} role="listbox" aria-label={label}>
        {items.map((item, index) => (
          <li key={item.id} role="presentation">
            <button
              id={`${id}-${index}`}
              className="capture-suggestion-option"
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => {
                event.preventDefault();
                onChoose(index);
              }}
              onMouseEnter={() => onActivate(index)}
            >
              {item.shortcut
                ? <kbd aria-hidden="true">{item.shortcut}</kbd>
                : (
                  <span
                    className="capture-suggestion-mark"
                    aria-hidden="true"
                    style={item.color ? { backgroundColor: item.color } : undefined}
                  />
                )}
              <span className="capture-suggestion-name">{item.name}</span>
              {item.detail && <span className="capture-suggestion-path">{item.detail}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
