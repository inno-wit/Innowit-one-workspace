import React, { useState, useId } from 'react';
import { cn } from '@/lib/utils';

export function formatCompactNumber(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
  return `${sign}${Math.round(abs).toLocaleString()}`;
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}

export interface GroupedBarChartProps {
  data: Array<Record<string, string | number>>;
  categoryKey: string;
  series: ChartSeries[];
  height?: number;
  valueFormatter?: (value: number) => string;
  yAxisFormatter?: (value: number) => string;
  unitLabel?: string;
  className?: string;
}

export function GroupedBarChart({
  data,
  categoryKey,
  series,
  height = 240,
  valueFormatter = (v) => v.toLocaleString(),
  yAxisFormatter = formatCompactNumber,
  unitLabel,
  className,
}: GroupedBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-12 text-xs text-[#64748B]">
        No data available for chart
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => series.map((s) => Math.max(0, Number(d[s.key] || 0))))
  );
  const niceMax = maxVal * 1.15;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  const padLeft = 52;
  const padRight = 12;
  const padTop = 16;
  const padBottom = 30;
  const width = 640;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const groupW = plotW / data.length;
  const barGap = 4;
  const innerW = Math.min(groupW * 0.68, series.length * 26 + (series.length - 1) * barGap);
  const barW = Math.max(6, (innerW - barGap * (series.length - 1)) / series.length);

  const hovered = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className={cn('relative w-full', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-4">
          {series.map((s) => (
            <div key={s.key} className="flex items-center gap-1.5 text-[12px] text-[#475569]">
              <span
                className="h-2.5 w-2.5 rounded-[3px] shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span>{s.label}</span>
            </div>
          ))}
        </div>
        {unitLabel && <span className="text-[11px] font-mono text-[#8393A7]">{unitLabel}</span>}
      </div>

      <div className="w-full overflow-x-auto no-scrollbar">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[360px] select-none overflow-visible"
          role="img"
          aria-label="Grouped comparison bar chart"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {ticks.map((t) => {
            const val = niceMax * t;
            const y = padTop + plotH - t * plotH;
            return (
              <g key={t}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                  stroke={t === 0 ? '#CBD5E1' : '#EDF2F7'}
                  strokeWidth={1}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-[#8393A7] text-[10px] font-mono"
                >
                  {yAxisFormatter(val)}
                </text>
              </g>
            );
          })}

          {data.map((row, idx) => {
            const gx = padLeft + idx * groupW;
            const startX = gx + (groupW - (barW * series.length + barGap * (series.length - 1))) / 2;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={idx}
                onMouseEnter={() => setHoveredIdx(idx)}
                className="cursor-pointer"
              >
                <rect
                  x={gx + 2}
                  y={padTop}
                  width={groupW - 4}
                  height={plotH}
                  rx={6}
                  fill={isHovered ? 'rgba(241,245,249,0.85)' : 'transparent'}
                />
                {series.map((s, sIdx) => {
                  const val = Math.max(0, Number(row[s.key] || 0));
                  const bh = Math.max(val > 0 ? 3 : 0, (val / niceMax) * plotH);
                  const bx = startX + sIdx * (barW + barGap);
                  const by = padTop + plotH - bh;
                  return (
                    <rect
                      key={s.key}
                      x={bx}
                      y={by}
                      width={barW}
                      height={bh}
                      rx={3.5}
                      fill={s.color}
                      opacity={hoveredIdx === null || isHovered ? 1 : 0.45}
                      className="transition-opacity duration-150"
                    />
                  );
                })}
                <text
                  x={gx + groupW / 2}
                  y={height - 10}
                  textAnchor="middle"
                  className={cn(
                    'text-[11px]',
                    isHovered ? 'fill-[#0F172A] font-semibold' : 'fill-[#64748B]'
                  )}
                >
                  {String(row[categoryKey])}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hovered && hoveredIdx !== null && (
        <div className="pointer-events-none mt-2 rounded-xl border border-[#E6ECF2] bg-[#141D2E] text-white px-3.5 py-2.5 text-[11.5px] shadow-lg flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-white">{String(hovered[categoryKey])}</span>
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-slate-200 tabular-nums">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className="text-slate-400">{s.label}:</span>
              <span className="font-semibold text-white">
                {valueFormatter(Number(hovered[s.key] || 0))}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export interface TrendAreaChartProps {
  data: Array<Record<string, string | number>>;
  categoryKey: string;
  series: ChartSeries[];
  height?: number;
  valueFormatter?: (value: number) => string;
  yAxisFormatter?: (value: number) => string;
  unitLabel?: string;
  className?: string;
}

export function TrendAreaChart({
  data,
  categoryKey,
  series,
  height = 230,
  valueFormatter = (v) => v.toLocaleString(),
  yAxisFormatter = formatCompactNumber,
  unitLabel,
  className,
}: TrendAreaChartProps) {
  const uid = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) return null;

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => series.map((s) => Math.max(0, Number(d[s.key] || 0))))
  );
  const niceMax = maxVal * 1.15;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 30;
  const width = 640;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const stepX = data.length > 1 ? plotW / (data.length - 1) : plotW;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  const getPath = (points: Array<{ x: number; y: number }>) => {
    if (points.length === 0) return '';
    if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
    let d = `M ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cx = (p0.x + p1.x) / 2;
      d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    return d;
  };

  const hovered = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className={cn('relative w-full', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-4">
          {series.map((s) => (
            <div key={s.key} className="flex items-center gap-1.5 text-[12px] text-[#475569]">
              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
              <span>{s.label}</span>
            </div>
          ))}
        </div>
        {unitLabel && <span className="text-[11px] font-mono text-[#8393A7]">{unitLabel}</span>}
      </div>

      <div className="w-full overflow-x-auto no-scrollbar">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[340px] select-none overflow-visible"
          role="img"
          aria-label="Trend area chart"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            {series.map((s) => (
              <linearGradient
                key={s.key}
                id={`area-${uid}-${s.key}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={s.color} stopOpacity="0.18" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
              </linearGradient>
            ))}
          </defs>

          {ticks.map((t) => {
            const val = niceMax * t;
            const y = padTop + plotH - t * plotH;
            return (
              <g key={t}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                  stroke={t === 0 ? '#CBD5E1' : '#EDF2F7'}
                  strokeWidth={1}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-[#8393A7] text-[10px] font-mono"
                >
                  {yAxisFormatter(val)}
                </text>
              </g>
            );
          })}

          {series.map((s, sIdx) => {
            const pts = data.map((row, idx) => ({
              x: padLeft + idx * stepX,
              y: padTop + plotH - (Math.max(0, Number(row[s.key] || 0)) / niceMax) * plotH,
            }));
            const linePath = getPath(pts);
            const areaPath =
              pts.length > 0
                ? `${linePath} L ${pts[pts.length - 1].x} ${padTop + plotH} L ${pts[0].x} ${padTop + plotH} Z`
                : '';

            return (
              <g key={s.key}>
                {sIdx === 0 && areaPath && (
                  <path d={areaPath} fill={`url(#area-${uid}-${s.key})`} />
                )}
                <path
                  d={linePath}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {pts.map((p, idx) =>
                  hoveredIdx === idx ? (
                    <circle
                      key={idx}
                      cx={p.x}
                      cy={p.y}
                      r={4.5}
                      fill="#FFFFFF"
                      stroke={s.color}
                      strokeWidth={2.5}
                    />
                  ) : null
                )}
              </g>
            );
          })}

          {hoveredIdx !== null && (
            <line
              x1={padLeft + hoveredIdx * stepX}
              x2={padLeft + hoveredIdx * stepX}
              y1={padTop}
              y2={padTop + plotH}
              stroke="#CBD5E1"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}

          {data.map((row, idx) => {
            const x = padLeft + idx * stepX;
            const zoneW = data.length > 1 ? stepX : plotW;
            return (
              <g key={idx} onMouseEnter={() => setHoveredIdx(idx)} className="cursor-pointer">
                <rect
                  x={x - zoneW / 2}
                  y={padTop}
                  width={zoneW}
                  height={plotH + padBottom}
                  fill="transparent"
                />
                <text
                  x={x}
                  y={height - 10}
                  textAnchor="middle"
                  className={cn(
                    'text-[11px]',
                    hoveredIdx === idx ? 'fill-[#0F172A] font-semibold' : 'fill-[#64748B]'
                  )}
                >
                  {String(row[categoryKey])}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hovered && (
        <div className="pointer-events-none mt-2 rounded-xl border border-[#E6ECF2] bg-[#141D2E] text-white px-3.5 py-2 text-[11.5px] shadow-lg flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold">{String(hovered[categoryKey])}</span>
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 tabular-nums">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
              <span className="text-slate-400">{s.label}:</span>
              <span className="font-semibold text-white">
                {valueFormatter(Number(hovered[s.key] || 0))}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
  sublabel?: string;
}

export interface DonutChartProps {
  segments: DonutSegment[];
  centerLabel?: string;
  centerValue?: string;
  valueFormatter?: (value: number) => string;
  size?: number;
  className?: string;
}

export function DonutChart({
  segments,
  centerLabel,
  centerValue,
  valueFormatter = (v) => v.toLocaleString(),
  size = 164,
  className,
}: DonutChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const nonZero = segments.filter((s) => s.value > 0);
  const total = nonZero.reduce((sum, s) => sum + s.value, 0);

  const strokeWidth = 20;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let offsetAcc = 0;

  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row sm:items-center gap-5 min-w-0',
        className
      )}
    >
      <div
        className="relative shrink-0 mx-auto sm:mx-0"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          role="img"
          aria-label="Distribution donut chart"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#EDF2F7"
            strokeWidth={strokeWidth}
          />
          {total > 0 &&
            nonZero.map((seg, idx) => {
              const frac = seg.value / total;
              const dash = frac * circumference;
              const currentOffset = offsetAcc;
              offsetAcc += dash;
              const isActive = hoveredIdx === idx;
              return (
                <circle
                  key={seg.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={isActive ? strokeWidth + 3 : strokeWidth}
                  strokeDasharray={`${Math.max(1, dash - (nonZero.length > 1 ? 2 : 0))} ${circumference}`}
                  strokeDashoffset={-currentOffset}
                  opacity={hoveredIdx === null || isActive ? 1 : 0.4}
                  className="transition-all duration-150 cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                />
              );
            })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          {hoveredIdx !== null && nonZero[hoveredIdx] ? (
            <>
              <span className="text-[10.5px] font-medium text-[#64748B] truncate max-w-full">
                {nonZero[hoveredIdx].label}
              </span>
              <span className="text-[15px] font-bold text-[#0F172A] tabular-nums leading-tight mt-0.5">
                {total > 0 ? `${((nonZero[hoveredIdx].value / total) * 100).toFixed(0)}%` : '0%'}
              </span>
            </>
          ) : (
            <>
              {centerLabel && (
                <span className="text-[10.5px] font-medium text-[#64748B] truncate max-w-full">
                  {centerLabel}
                </span>
              )}
              {centerValue && (
                <span className="text-[16px] font-bold text-[#0F172A] tabular-nums leading-tight mt-0.5">
                  {centerValue}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex-1 min-w-0 space-y-2.5">
        {segments.map((seg, i) => {
          const activeIndex = nonZero.findIndex((n) => n.label === seg.label);
          const pct = total > 0 ? (seg.value / total) * 100 : 0;
          const isHovered = activeIndex >= 0 && hoveredIdx === activeIndex;
          return (
            <div
              key={seg.label}
              onMouseEnter={() => activeIndex >= 0 && setHoveredIdx(activeIndex)}
              onMouseLeave={() => setHoveredIdx(null)}
              className={cn(
                'flex items-center justify-between gap-3 rounded-lg px-2 py-1 transition-colors cursor-default',
                isHovered && 'bg-[#F5F8FC]'
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-[3px] shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-[#1E293B] truncate">
                    {seg.label}
                  </div>
                  {seg.sublabel && (
                    <div className="text-[11px] text-[#8393A7] truncate">{seg.sublabel}</div>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0 tabular-nums">
                <div className="text-[12.5px] font-semibold text-[#0F172A]">
                  {valueFormatter(seg.value)}
                </div>
                <div className="text-[10.5px] text-[#8393A7]">{pct.toFixed(0)}%</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface FunnelStage {
  label: string;
  count: number;
  value: number;
  color: string;
}

export interface FunnelChartProps {
  stages: FunnelStage[];
  valueFormatter?: (value: number) => string;
  className?: string;
}

export function FunnelChart({
  stages,
  valueFormatter = (v) => v.toLocaleString(),
  className,
}: FunnelChartProps) {
  const maxVal = Math.max(1, ...stages.map((s) => s.value));
  const totalCount = stages.reduce((sum, s) => sum + s.count, 0);

  return (
    <div className={cn('space-y-3.5', className)}>
      {stages.map((stage) => {
        const widthPct = stage.value > 0 ? Math.max(6, (stage.value / maxVal) * 100) : 0;
        const sharePct = totalCount > 0 ? (stage.count / totalCount) * 100 : 0;
        return (
          <div key={stage.label} className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-[3px] shrink-0"
                  style={{ backgroundColor: stage.color }}
                />
                <span className="text-[13px] font-medium text-[#1E293B]">{stage.label}</span>
                <span className="text-[11.5px] text-[#8393A7] tabular-nums">
                  {stage.count} {stage.count === 1 ? 'deal' : 'deals'} · {sharePct.toFixed(0)}%
                </span>
              </div>
              <span className="text-[12.5px] font-semibold text-[#0F172A] tabular-nums">
                {valueFormatter(stage.value)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${widthPct}%`, backgroundColor: stage.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface SparklineProps {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
}

export function Sparkline({
  values,
  color = '#1B2436',
  width = 76,
  height = 28,
}: SparklineProps) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 3;
  const stepX = (width - pad * 2) / (values.length - 1);

  const points = values.map((v, i) => {
    const x = pad + i * stepX;
    const y = height - pad - ((v - min) / range) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const last = values[values.length - 1];
  const lastY = height - pad - ((last - min) / range) * (height - pad * 2);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points.join(' ')}
      />
      <circle cx={width - pad} cy={lastY} r={2.5} fill={color} />
    </svg>
  );
}

export interface ProgressMeterProps {
  label: string;
  valueLabel: string;
  percent: number;
  color?: string;
  sublabel?: string;
}

export function ProgressMeter({
  label,
  valueLabel,
  percent,
  color = '#1B2436',
  sublabel,
}: ProgressMeterProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="font-medium text-[#1E293B] truncate">{label}</span>
        <span className="font-semibold text-[#0F172A] tabular-nums shrink-0">{valueLabel}</span>
      </div>
      <div className="h-2 w-full rounded-full bg-[#EDF2F7] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        />
      </div>
      {sublabel && <div className="text-[11px] text-[#8393A7]">{sublabel}</div>}
    </div>
  );
}
