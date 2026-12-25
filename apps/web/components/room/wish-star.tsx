import { useId } from 'react';

/** 角を丸めた星の輪郭（64×64） */
const STAR_PATH =
  'M27.5 10.6Q32.0 4.0 36.5 10.6L40.3 16.1Q42.6 19.4 46.4 20.6L52.9 22.5Q60.5 24.7 55.7 31.1L51.6 36.4Q49.1 39.6 49.2 43.6L49.4 50.3Q49.6 58.3 42.1 55.6L35.8 53.3Q32.0 52.0 28.2 53.3L21.9 55.6Q14.4 58.3 14.6 50.3L14.8 43.6Q14.9 39.6 12.4 36.4L8.3 31.1Q3.5 24.7 11.1 22.5L17.6 20.6Q21.4 19.4 23.7 16.1Z';

/** 願い事の入口に置く、木の星。色は看板（日報・管理室）に合わせている */
export function WishStar({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 68" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-wood`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c9a47c" />
          <stop offset="1" stopColor="#a98360" />
        </linearGradient>
        <clipPath id={`${id}-face`}>
          <path d={STAR_PATH} />
        </clipPath>
      </defs>
      {/* 側面。下にずらして厚みを出す */}
      <path d={STAR_PATH} transform="translate(0 3.5)" fill="#6f4d30" stroke="#5f3d1d" strokeWidth="0.8" />
      <path d={STAR_PATH} fill={`url(#${id}-wood)`} />
      <g clipPath={`url(#${id}-face)`} fill="none" stroke="#6b431c" strokeOpacity="0.16" strokeWidth="0.7">
        {/* 木目 */}
        <path d="M0 16C20 14 42 18 64 16M0 25C18 23 40 27 64 25M0 31C22 30 38 33 64 31M0 40C20 38 44 42 64 40M0 47C24 46 40 49 64 47M0 56C20 54 44 58 64 56" />
        {/* 縁に当たる光 */}
        <path d={STAR_PATH} transform="translate(0 1)" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.2" />
      </g>
      <path d={STAR_PATH} fill="none" stroke="#5f3d1d" strokeOpacity="0.65" strokeWidth="0.8" />
    </svg>
  );
}
