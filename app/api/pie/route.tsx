import { ImageResponse } from 'next/og';
import { parsePieParts, pieSlices } from '@/lib/pie';

export const runtime = 'nodejs';

const SIZE = 480;

/**
 * 月報卡的圓餅圖（PNG）。LINE 的卡片畫不出圓形，所以用圖片。
 * 網址只帶比例：/api/pie?p=620,250,130（千分比，加起來 1000），不含金額或任何人的資料。
 */
export async function GET(request: Request): Promise<Response> {
  const parts = parsePieParts(new URL(request.url).searchParams.get('p'));
  if (!parts) return new Response('bad request', { status: 400 });
  const center = SIZE / 2;
  const slices = pieSlices(parts, center, center, center - 8);
  return new ImageResponse(
    (
      <div style={{ display: 'flex', width: '100%', height: '100%', background: '#FFFFFF' }}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          {slices.map((slice, index) => (
            <path key={index} d={slice.d} fill={slice.color} stroke="#FFFFFF" strokeWidth={slices.length > 1 ? 4 : 0} />
          ))}
          <circle cx={center} cy={center} r={center * 0.5} fill="#FFFFFF" />
        </svg>
      </div>
    ),
    {
      width: SIZE,
      height: SIZE,
      // 同樣的比例永遠是同一張圖。
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
    },
  );
}
