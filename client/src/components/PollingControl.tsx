import React, { useState } from 'react';
import type { Cluster } from '../types';
import * as api from '../api';

interface Props {
  cluster: Cluster;
  onChanged: () => void;
}

export default function PollingControl({ cluster, onChanged }: Props) {
  const [interval, setInterval_] = useState(cluster.polling_interval_ms);
  const [saving, setSaving] = useState(false);

  const seconds = interval / 1000;
  const dirty = interval !== cluster.polling_interval_ms;

  const handleApply = async () => {
    setSaving(true);
    try {
      await api.updateCluster(cluster.id, { polling_interval_ms: interval });
      onChanged();
    } catch (err) {
      console.error(err);
    }
    setSaving(false);
  };

  return (
    <section className="polling-control">
      <h2>Polling Interval</h2>
      <p className="muted">
        Applies to: <strong>{cluster.name}</strong>
      </p>
      <div className="polling-slider-row">
        <span className="poll-label">5s</span>
        <input
          type="range"
          min={5000}
          max={300000}
          step={1000}
          value={interval}
          onChange={e => setInterval_(Number(e.target.value))}
        />
        <span className="poll-label">5m</span>
      </div>
      <div className="polling-value">
        <input
          type="number"
          min={5}
          max={300}
          value={seconds}
          onChange={e => {
            const v = Math.max(5, Math.min(300, Number(e.target.value) || 5));
            setInterval_(v * 1000);
          }}
        />
        <span>seconds</span>
        {dirty && (
          <button className="btn btn-primary btn-sm" onClick={handleApply} disabled={saving}>
            {saving ? 'Saving...' : 'Apply'}
          </button>
        )}
      </div>
    </section>
  );
}
