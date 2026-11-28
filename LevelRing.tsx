import { getLevel, levelProgress } from '../data';

interface Props {
  elo: number;
  size?: number;
}

export default function LevelRing({ elo, size = 64 }: Props) {
  const level = getLevel(elo);
  const progress = levelProgress(elo);
  const stroke = 4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;

  return (
    <div className="level-ring" style={{ width: size, height: size }} title={`LEVEL ${level.label}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={level.color}
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progress)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="level-ring-label" style={{ color: level.color }}>
        {level.label}
      </span>
    </div>
  );
}
