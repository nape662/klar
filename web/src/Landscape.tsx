// Главный образ приложения: долина в тумане. Чем больше сделано сегодня, тем выше солнце и яснее вид.
export function Landscape({ clarity }: { clarity: number }) {
  const fog = (k: number) => ({ opacity: Math.max(0, 1 - clarity * k) })
  return (
    <svg className="land" viewBox="0 0 400 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true"
      style={{ '--clarity': clarity } as React.CSSProperties}>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="sky-a" /><stop offset=".75" className="sky-b" />
        </linearGradient>
        <radialGradient id="glow"><stop offset="0" className="glow-a" /><stop offset="1" className="glow-b" /></radialGradient>
        <radialGradient id="mist"><stop offset="0" className="mist-a" /><stop offset=".55" className="mist-b" /><stop offset="1" className="mist-c" /></radialGradient>
        <linearGradient id="river" x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="river-a" /><stop offset="1" className="river-b" /></linearGradient>
      </defs>
      <rect width="400" height="520" fill="url(#sky)" />
      <g className="sun"><circle cx="256" cy="196" r="150" fill="url(#glow)" /><circle cx="256" cy="196" r="33" className="sun-disc" /></g>

      <path className="m1" d="M0 292 L38 262 70 276 118 218 150 246 178 226 226 274 262 250 306 212 340 244 372 228 400 252 V520 H0Z" />
      <path className="snow" d="M118 218 L104 235 114 233 121 241 131 233 139 236Z M306 212 L290 227 301 226 309 234 318 225 325 229Z" />
      <ellipse className="fog f1" cx="140" cy="300" rx="330" ry="46" fill="url(#mist)" style={fog(1.15)} />
      <path className="m2" d="M0 330 C46 296 92 292 140 316 S232 336 278 306 356 282 400 304 V520 H0Z" />
      <ellipse className="fog f2" cx="290" cy="340" rx="320" ry="44" fill="url(#mist)" style={fog(1.05)} />
      <path className="m3" d="M0 366 C60 344 118 352 172 372 S300 392 400 350 V520 H0Z" />
      <path className="trees" d={TREES} />
      <path fill="url(#river)" d="M212 380 C236 392 176 404 196 420 S296 440 262 470 176 498 168 520 H312 C318 494 352 478 334 450 S236 424 232 408 250 390 222 380Z" />
      <g className="church"><path d="M106 372 v-20 h20 v20Z M106 352 l10-26 10 26Z M126 372 v-13 h24 v13Z M124 359 l6-9 h16 l6 9Z" /></g>
      <ellipse className="fog f3" cx="110" cy="386" rx="300" ry="50" fill="url(#mist)" style={fog(0.95)} />
      <path className="m4" d="M0 432 C52 410 104 416 150 440 S210 486 176 520 H0Z M400 424 C360 420 330 440 326 466 S316 500 322 520 H400Z" />
      <ellipse className="fog f4" cx="270" cy="440" rx="330" ry="56" fill="url(#mist)" style={fog(1)} />
    </svg>
  )
}

// Ельник: ряд треугольников по линии холма.
const TREES = [
  [14, 366, 20], [27, 362, 26], [41, 360, 22], [54, 357, 30], [69, 356, 21], [82, 356, 25],
  [288, 380, 22], [302, 378, 29], [316, 374, 23], [330, 370, 32], [345, 366, 24], [359, 361, 30], [374, 357, 22], [389, 353, 28],
].map(([x, y, h]) => `M${x - h * 0.27} ${y + 5} L${x} ${y - h} ${x + h * 0.27} ${y + 5}Z`).join(' ')
