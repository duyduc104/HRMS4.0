import { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';

interface ChartData {
  chartType: 'bar' | 'line' | 'pie';
  title: string;
  data: Record<string, any>[];
  xKey?: string;
  yKey?: string;
  seriesKey?: string;
  valueKey?: string;
  unit?: string;
  colors?: string[];
}

const DEFAULT_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];

function formatCompactValue(val: any): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? '');
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) {
    return `${(num / 1_000_000_000).toFixed(abs % 1_000_000_000 === 0 ? 0 : 1)}tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}tr`;
  }
  if (abs >= 10_000) {
    return `${(num / 1_000).toFixed(0)}k`;
  }
  return new Intl.NumberFormat('vi-VN').format(num);
}

function formatFullValue(val: any, unit?: string): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? '');
  const formatted = new Intl.NumberFormat('vi-VN').format(num);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function ChatChart({ chartData }: { chartData: ChartData }) {
  const normalized = useMemo(() => {
    if (!chartData || !Array.isArray(chartData.data) || chartData.data.length === 0) {
      return null;
    }

    const sample = chartData.data[0] || {};
    const keys = Object.keys(sample);

    // Tự động dò khóa nhãn (xKey) và khóa số liệu (yKey) nếu AI trả tên cột tùy biến (VD: period, month, totalNetPayroll...)
    let resolvedXKey = chartData.xKey || chartData.seriesKey || '';
    if (!resolvedXKey || !(resolvedXKey in sample)) {
      resolvedXKey =
        ['name', 'period', 'month', 'label', 'department', 'employee'].find((k) => k in sample) ||
        keys.find((k) => typeof sample[k] === 'string') ||
        keys[0] ||
        'name';
    }

    let resolvedYKey = chartData.yKey || chartData.valueKey || '';
    if (!resolvedYKey || !(resolvedYKey in sample)) {
      resolvedYKey =
        ['value', 'count', 'lateCount', 'totalNetPayroll', 'netSalary', 'leaveDays', 'presentCount', 'total'].find(
          (k) => k in sample && !isNaN(Number(sample[k]))
        ) ||
        keys.find((k) => k !== resolvedXKey && typeof sample[k] === 'number') ||
        keys.find((k) => k !== resolvedXKey && !isNaN(Number(sample[k]))) ||
        'value';
    }

    const cleanRows = chartData.data.map((row) => ({
      ...row,
      [resolvedXKey]: String(row[resolvedXKey] ?? ''),
      [resolvedYKey]: Number(row[resolvedYKey] ?? 0),
    }));

    return {
      rows: cleanRows,
      xKey: resolvedXKey,
      yKey: resolvedYKey,
    };
  }, [chartData]);

  if (!normalized) return null;

  const { rows, xKey, yKey } = normalized;
  const minWidth = rows.length > 6 ? rows.length * 54 + 60 : undefined;

  const renderChart = () => {
    switch (chartData.chartType) {
      case 'pie':
        return (
          <PieChart margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
            <Tooltip
              formatter={(val: any) => [formatFullValue(val, chartData.unit), 'Giá trị']}
              contentStyle={{
                borderRadius: '8px',
                border: '1px solid #e5e7eb',
                boxShadow: '0 4px 10px rgb(0 0 0 / 0.08)',
                fontSize: '11px',
                padding: '6px 10px',
              }}
            />
            <Legend verticalAlign="bottom" height={28} wrapperStyle={{ fontSize: '11px' }} />
            <Pie
              data={rows}
              dataKey={yKey}
              nameKey={xKey}
              cx="50%"
              cy="46%"
              outerRadius={62}
              innerRadius={28}
              paddingAngle={3}
            >
              {rows.map((_, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={
                    chartData.colors?.[index % chartData.colors.length] ||
                    DEFAULT_COLORS[index % DEFAULT_COLORS.length]
                  }
                />
              ))}
            </Pie>
          </PieChart>
        );

      case 'line':
        return (
          <LineChart data={rows} margin={{ top: 10, right: 14, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey={xKey} fontSize={10} tickLine={false} axisLine={false} />
            <YAxis
              fontSize={10}
              tickLine={false}
              axisLine={false}
              width={46}
              allowDecimals={false}
              tickFormatter={formatCompactValue}
            />
            <Tooltip
              formatter={(val: any) => [formatFullValue(val, chartData.unit), 'Số liệu']}
              contentStyle={{
                borderRadius: '8px',
                border: '1px solid #e5e7eb',
                boxShadow: '0 4px 10px rgb(0 0 0 / 0.08)',
                fontSize: '11px',
                padding: '6px 10px',
              }}
            />
            <Line
              type="monotone"
              dataKey={yKey}
              stroke={chartData.colors?.[0] || DEFAULT_COLORS[0]}
              strokeWidth={2.5}
              dot={{ r: 4 }}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        );

      case 'bar':
      default:
        return (
          <BarChart data={rows} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey={xKey} fontSize={10} tickLine={false} axisLine={false} />
            <YAxis
              fontSize={10}
              tickLine={false}
              axisLine={false}
              width={46}
              allowDecimals={false}
              tickFormatter={formatCompactValue}
            />
            <Tooltip
              formatter={(val: any) => [formatFullValue(val, chartData.unit), 'Số liệu']}
              contentStyle={{
                borderRadius: '8px',
                border: '1px solid #e5e7eb',
                boxShadow: '0 4px 10px rgb(0 0 0 / 0.08)',
                fontSize: '11px',
                padding: '6px 10px',
              }}
            />
            <Bar
              dataKey={yKey}
              fill={chartData.colors?.[0] || DEFAULT_COLORS[0]}
              radius={[5, 5, 0, 0]}
              maxBarSize={42}
            />
          </BarChart>
        );
    }
  };

  return (
    <div className="bg-surface border border-border p-3 rounded-xl mt-2 shadow-sm w-full min-w-[250px] overflow-x-auto">
      <h4 className="font-bold text-xs text-center mb-2 text-text-primary whitespace-normal">
        {chartData.title}
      </h4>
      <div
        className="h-[210px]"
        style={{ width: minWidth ? `${minWidth}px` : '100%', minWidth: '240px' }}
      >
        <ResponsiveContainer width="100%" height="100%">
          {renderChart()}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
