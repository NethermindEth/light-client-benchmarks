import { execFile } from 'node:child_process';
import { get } from 'node:http';
import { promisify } from 'node:util';
import { now } from './rpc.mjs';

const run = promisify(execFile);
const counter = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export function dockerSocketPath(host) {
  if (host?.startsWith('unix://')) return host.slice('unix://'.length);
  if (host?.startsWith('npipe:////./pipe/')) return host.slice('npipe://'.length).replaceAll('/', '\\');
  return undefined;
}

function readJson(socketPath, path) {
  return new Promise((resolve, reject) => {
    const request = get({ socketPath, path, signal: AbortSignal.timeout(4000) }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('Docker Engine HTTP ' + response.statusCode));
        return;
      }
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 1024 ** 2) request.destroy(new Error('Docker Engine response exceeded 1 MiB'));
      });
      response.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
      response.on('error', reject);
    });
    request.on('error', reject);
  });
}

export function dockerResourceCounters(stats) {
  const memory = stats.memory_stats;
  const usage = counter(memory?.usage);
  const inactiveFile = counter(memory?.stats?.total_inactive_file ?? memory?.stats?.inactive_file);
  const interfaces = Object.values(stats.networks ?? {});
  function net(key) {
    const values = interfaces.map(iface => counter(iface[key]));
    return values.length && values.every(Number.isFinite) ? counter(values.reduce((sum, value) => sum + value, 0)) : undefined;
  }
  return {
    resourceSource: 'docker-engine',
    memBytes: usage !== undefined && inactiveFile !== undefined && inactiveFile <= usage ? usage - inactiveFile : undefined,
    memCgroupBytes: usage,
    memAnonBytes: counter(memory?.stats?.total_rss ?? memory?.stats?.anon),
    memFileBytes: counter(memory?.stats?.total_cache ?? memory?.stats?.file),
    memInactiveFileBytes: inactiveFile,
    cpuTimeNs: counter(stats.cpu_stats?.cpu_usage?.total_usage),
    netRxBytes: net('rx_bytes'),
    netTxBytes: net('tx_bytes'),
    kernelTasks: counter(stats.pids_stats?.current),
  };
}

/** Reads one Linux container snapshot over the selected local Docker socket or named pipe. */
export async function openDockerSampler() {
  const host = !process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST ||
    (await run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { timeout: 4000 })).stdout.trim();
  const socketPath = dockerSocketPath(host);
  if (!socketPath) return undefined;
  const version = await readJson(socketPath, '/version');
  const apiMinor = /^1\.(\d+)$/.exec(version.ApiVersion)?.[1];
  if (version.Os !== 'linux' || !(Number(apiMinor) >= 41)) return undefined;
  return async id => {
    const requestedMs = now();
    const stats = await readJson(socketPath, '/v' + version.ApiVersion + '/containers/' + encodeURIComponent(id) + '/stats?stream=false&one-shot=true');
    return { ...dockerResourceCounters(stats), requestedMs, observedMs: now() };
  };
}
