import https from 'https';
import http from 'http';

export interface ScaleClusterConfig {
  ip_address: string;
  username: string;
  password: string;
  ssl_verify: boolean;
}

export class ScaleApiClient {
  private baseUrl: string;
  private authHeader: string;
  private agent: https.Agent;

  constructor(private config: ScaleClusterConfig) {
    this.baseUrl = `https://${config.ip_address}/rest/v1`;
    this.authHeader = 'Basic ' + Buffer.from(`${config.username}:${config.password}`).toString('base64');
    this.agent = new https.Agent({
      rejectUnauthorized: config.ssl_verify,
      keepAlive: true,
    });
  }

  async request<T = any>(endpoint: string, timeoutMs: number = 15000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const url = new URL(`${this.baseUrl}${endpoint}`);

      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname,
        method: 'GET',
        headers: {
          'Authorization': this.authHeader,
          'Accept': 'application/json',
        },
        agent: this.agent,
        timeout: timeoutMs,
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(data));
            } catch {
              reject(new Error(`Invalid JSON from ${endpoint}: ${data.substring(0, 200)}`));
            }
          } else {
            reject(new Error(`HTTP ${res.statusCode} from ${endpoint}: ${data.substring(0, 200)}`));
          }
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Request timeout after ${timeoutMs}ms for ${endpoint}`));
      });

      req.end();
    });
  }

  async getVMStats(): Promise<any[]> {
    return this.requestWithRetry('/VirDomainStats');
  }

  async getNodeStats(): Promise<any[]> {
    return this.requestWithRetry('/Node');
  }

  /** Fetch VM list from /rest/v1/VirDomain to get name→uuid mapping */
  async getVMList(): Promise<any[]> {
    return this.requestWithRetry('/VirDomain');
  }

  /** Test connectivity by fetching the Node endpoint */
  async testConnection(): Promise<{ ok: boolean; error?: string; nodeCount?: number }> {
    try {
      const nodes = await this.request<any[]>('/Node', 10000);
      return { ok: true, nodeCount: Array.isArray(nodes) ? nodes.length : 0 };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  private async requestWithRetry<T = any>(endpoint: string, maxRetries: number = 2): Promise<T> {
    let lastError: Error | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await this.request<T>(endpoint);
      } catch (err: any) {
        lastError = err;
        if (attempt < maxRetries) {
          const delayMs = Math.pow(2, attempt) * 1000; // 1s, 2s
          await new Promise(r => setTimeout(r, delayMs));
        }
      }
    }
    throw lastError;
  }

  destroy(): void {
    this.agent.destroy();
  }
}
