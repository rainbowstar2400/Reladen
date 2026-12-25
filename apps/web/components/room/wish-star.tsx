/** 角を丸めた星の輪郭（64×64） */
const STAR_PATH =
  'M27.5 10.6Q32.0 4.0 36.5 10.6L40.3 16.1Q42.6 19.4 46.4 20.6L52.9 22.5Q60.5 24.7 55.7 31.1L51.6 36.4Q49.1 39.6 49.2 43.6L49.4 50.3Q49.6 58.3 42.1 55.6L35.8 53.3Q32.0 52.0 28.2 53.3L21.9 55.6Q14.4 58.3 14.6 50.3L14.8 43.6Q14.9 39.6 12.4 36.4L8.3 31.1Q3.5 24.7 11.1 22.5L17.6 20.6Q21.4 19.4 23.7 16.1Z';

/** 願い事の入口に置く、ガラスの星。質感は GlassPanel に合わせている */
export function WishStar() {
  return (
    <span className="relative block h-16 w-16 rotate-[10deg]" aria-hidden="true">
      {/* 机に落ちる影。親に filter をかけると背景のぼかしが効かなくなるので、別に描く */}
      <svg viewBox="0 0 64 64" className="absolute inset-0 translate-x-[2px] translate-y-[7px] overflow-visible blur-[5px]">
        <path d={STAR_PATH} fill="rgba(30,16,4,0.42)" />
      </svg>
      <span
        className="absolute inset-0 bg-white/35 backdrop-blur-[18px] saturate-125"
        style={{ clipPath: `path('${STAR_PATH}')` }}
      >
        <span className="absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.75)_15%,rgba(255,255,255,0.25)_48%,rgba(255,255,255,0.05)_70%,rgba(255,255,255,0.25))] opacity-90" />
        <span className="absolute inset-0 bg-[linear-gradient(to_top,rgba(4,18,30,0.12),transparent_40%)]" />
      </span>
      <svg viewBox="0 0 64 64" className="absolute inset-0 overflow-visible">
        <path d={STAR_PATH} fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.2" />
      </svg>
    </span>
  );
}
