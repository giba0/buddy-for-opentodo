import { MOD_KEY } from "./platform";

/** Pin and close, for the pages of the floating window. */
export function PageButtons({ pinned, onTogglePin, onClose }: {
  pinned: boolean;
  onTogglePin?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="page-buttons">
      {onTogglePin && (
        <button type="button" aria-pressed={pinned} aria-label="Keep this window open" title={`Keep open while you use other windows (${MOD_KEY}+Shift+P)`} onClick={onTogglePin}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3h6l-1 5 3 3v1.5H5V11l3-3-1-5Zm3 9.5V18" /></svg>
        </button>
      )}
      <button type="button" aria-label="Close" title="Close" onClick={onClose}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.500 5.500l9 9M14.500 5.500l-9 9" /></svg>
      </button>
    </div>
  );
}
