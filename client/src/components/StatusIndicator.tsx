import React from 'react';

interface Props {
  error: string | null;
  size?: number;
}

export default function StatusIndicator({ error, size = 10 }: Props) {
  const color = error ? '#ef4444' : '#22c55e';
  const title = error ?? 'Connected';

  return (
    <span
      className="status-dot"
      title={title}
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        backgroundColor: color,
        flexShrink: 0,
      }}
    />
  );
}
