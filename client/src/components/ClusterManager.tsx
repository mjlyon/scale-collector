import React, { useState } from 'react';
import type { Cluster, ClusterInput } from '../types';
import * as api from '../api';
import StatusIndicator from './StatusIndicator';

interface Props {
  clusters: Cluster[];
  onChanged: () => void;
}

const EMPTY_FORM: ClusterInput & { ssl_verify: boolean } = {
  name: '',
  ip_address: '',
  username: '',
  password: '',
  polling_interval_ms: 5000,
  ssl_verify: false,
};

export default function ClusterManager({ clusters, onChanged }: Props) {
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditId(null);
    setShowForm(false);
    setError(null);
    setTestResult(null);
  };

  const handleSave = async () => {
    setError(null);
    setSaving(true);
    try {
      if (editId) {
        await api.updateCluster(editId, form);
      } else {
        await api.createCluster(form);
      }
      resetForm();
      onChanged();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (c: Cluster) => {
    setForm({
      name: c.name,
      ip_address: c.ip_address,
      username: c.username,
      password: '',
      polling_interval_ms: c.polling_interval_ms,
      ssl_verify: c.ssl_verify === 1,
    });
    setEditId(c.id);
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Remove this cluster? Historical data will be deleted.')) return;
    await api.deleteCluster(id);
    onChanged();
  };

  const handleTest = async (id: string) => {
    setTesting(id);
    setTestResult(null);
    try {
      const result = await api.testCluster(id);
      setTestResult(result.ok
        ? `Connected! Found ${result.nodeCount} node(s).`
        : `Failed: ${result.error}`
      );
    } catch (err: any) {
      setTestResult(`Error: ${err.message}`);
    }
    setTesting(null);
  };

  const handleTestAdhoc = async () => {
    setTesting('adhoc');
    setTestResult(null);
    try {
      const result = await api.testAdhoc({
        ip_address: form.ip_address,
        username: form.username,
        password: form.password,
        ssl_verify: form.ssl_verify,
      });
      setTestResult(result.ok
        ? `Connected! Found ${result.nodeCount} node(s).`
        : `Failed: ${result.error}`
      );
    } catch (err: any) {
      setTestResult(`Error: ${err.message}`);
    }
    setTesting(null);
  };

  return (
    <section className="cluster-manager">
      <div className="section-header">
        <h2>Cluster Connections</h2>
        {!showForm && (
          <button className="btn btn-primary" onClick={() => { resetForm(); setShowForm(true); }}>
            + Add Cluster
          </button>
        )}
      </div>

      {/* ---- Form ---- */}
      {showForm && (
        <div className="cluster-form">
          <h3>{editId ? 'Edit Cluster' : 'Add New Cluster'}</h3>
          <div className="form-grid">
            <label>
              <span>Cluster Name</span>
              <input
                type="text"
                placeholder="e.g. Production HQ"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              />
            </label>
            <label>
              <span>IP Address</span>
              <input
                type="text"
                placeholder="e.g. 192.168.1.100"
                value={form.ip_address}
                onChange={e => setForm(f => ({ ...f, ip_address: e.target.value }))}
              />
            </label>
            <label>
              <span>Username</span>
              <input
                type="text"
                placeholder="admin"
                value={form.username}
                onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
              />
            </label>
            <label>
              <span>Password</span>
              <input
                type="password"
                placeholder={editId ? '(leave blank to keep)' : 'password'}
                value={form.password}
                onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.ssl_verify}
                onChange={e => setForm(f => ({ ...f, ssl_verify: e.target.checked }))}
              />
              <span>Verify SSL Certificate</span>
            </label>
          </div>

          {error && <div className="form-error">{error}</div>}
          {testResult && <div className={`form-test ${testResult.startsWith('Connected') ? 'success' : 'fail'}`}>{testResult}</div>}

          <div className="form-actions">
            <button className="btn btn-secondary" onClick={resetForm}>Cancel</button>
            <button
              className="btn btn-outline"
              onClick={handleTestAdhoc}
              disabled={!form.ip_address || !form.username || !form.password || testing === 'adhoc'}
            >
              {testing === 'adhoc' ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              className="btn btn-primary"
              onClick={handleSave}
              disabled={saving || !form.name || !form.ip_address || !form.username || (!editId && !form.password)}
            >
              {saving ? 'Saving...' : editId ? 'Update' : 'Add Cluster'}
            </button>
          </div>
        </div>
      )}

      {/* ---- Cluster list ---- */}
      <div className="cluster-list">
        {clusters.map(c => (
          <div key={c.id} className="cluster-card">
            <div className="cluster-card-header">
              <StatusIndicator error={c.last_error} size={12} />
              <strong>{c.name}</strong>
              <span className="cluster-ip">{c.ip_address}</span>
            </div>
            <div className="cluster-card-meta">
              <span>User: {c.username}</span>
              <span>Poll: {c.polling_interval_ms / 1000}s</span>
              <span>{c.enabled ? 'Enabled' : 'Disabled'}</span>
            </div>
            {c.last_error && <div className="cluster-error">{c.last_error}</div>}
            <div className="cluster-card-actions">
              <button className="btn btn-sm" onClick={() => handleTest(c.id)} disabled={testing === c.id}>
                {testing === c.id ? 'Testing...' : 'Test'}
              </button>
              <button className="btn btn-sm" onClick={() => handleEdit(c)}>Edit</button>
              <button className="btn btn-sm btn-danger" onClick={() => handleDelete(c.id)}>Remove</button>
            </div>
            {testing === c.id && testResult && (
              <div className={`form-test ${testResult.startsWith('Connected') ? 'success' : 'fail'}`}>{testResult}</div>
            )}
          </div>
        ))}
        {clusters.length === 0 && (
          <p className="muted">No clusters configured yet. Click "Add Cluster" to get started.</p>
        )}
      </div>
    </section>
  );
}
