import { cx } from './ui';

/** Soft background and figure colour pairs; each person always gets the same one. */
const tones = [
  { background: '#ecdcc0', figure: '#a8742f', shade: '#7d5520' },
  { background: '#d5f2e6', figure: '#1a9e5c', shade: '#127a46' },
  { background: '#ffe7cc', figure: '#d9822b', shade: '#a85f17' },
  { background: '#fbdde3', figure: '#d6456a', shade: '#a82e4f' },
  { background: '#e7e0ff', figure: '#6e56cf', shade: '#5140a3' },
  { background: '#d6f0f5', figure: '#1d8aa5', shade: '#146b80' },
];

function toneFor(name: string) {
  // djb2 with a final mix, so short names that differ by one letter still land on different colours.
  let hash = 5381;
  for (const letter of name) hash = ((hash << 5) + hash + letter.charCodeAt(0)) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x5bd1e995);
  hash ^= hash >>> 15;
  return tones[(hash >>> 0) % tones.length];
}

/** The person's photo when they uploaded one; otherwise a drawn person on a colour picked from their name. */
export function Avatar({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  const tone = toneFor(name || '؟');
  if (src) {
    return (
      <span className={cx('relative block shrink-0 overflow-hidden rounded-full bg-subtle ring-2 ring-white', className)} aria-hidden>
        <img src={src} alt="" className="size-full object-cover" />
      </span>
    );
  }
  return (
    <span className={cx('relative block shrink-0 overflow-hidden rounded-full ring-2 ring-white', className)} style={{ background: tone.background }} aria-hidden>
      <svg viewBox="0 0 40 40" className="size-full">
        <path d="M6.5 41c.8-8.6 6.4-13.6 13.5-13.6S32.7 32.4 33.5 41z" fill={tone.figure} />
        <circle cx="20" cy="16.6" r="7.2" fill={tone.figure} stroke={tone.background} strokeWidth="1.6" />
        <path d="M12.9 16c-.3-4.6 2.9-8.1 7.3-8.1 4.2 0 7.3 3 7.1 7.4-2.6-.1-5.4-1.2-7.3-3.2-1.6 2.1-4.2 3.6-7.1 3.9z" fill={tone.shade} />
      </svg>
    </span>
  );
}
