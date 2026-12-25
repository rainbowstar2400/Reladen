/** 願い事の星。角を丸めてある。色は文字色に合わせる */
export function WishStar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="currentColor" aria-hidden="true">
      <path d="M27.5 10.6Q32.0 4.0 36.5 10.6L40.3 16.1Q42.6 19.4 46.4 20.6L52.9 22.5Q60.5 24.7 55.7 31.1L51.6 36.4Q49.1 39.6 49.2 43.6L49.4 50.3Q49.6 58.3 42.1 55.6L35.8 53.3Q32.0 52.0 28.2 53.3L21.9 55.6Q14.4 58.3 14.6 50.3L14.8 43.6Q14.9 39.6 12.4 36.4L8.3 31.1Q3.5 24.7 11.1 22.5L17.6 20.6Q21.4 19.4 23.7 16.1Z" />
    </svg>
  );
}
