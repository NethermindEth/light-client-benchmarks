// Removes request bodies from a capture's non-RPC HTTP log before publishing: auth, storage and
// notification APIs can carry tokens or signed payloads. JSON-RPC traffic stays in rpc.jsonl.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const file = `${process.argv[2]}/http.jsonl`;
if (existsSync(file)) {
  const out = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { const e = JSON.parse(l); delete e.body; return JSON.stringify(e); });
  writeFileSync(file, out.join('\n') + '\n');
  console.log(`scrubbed ${out.length} entries in ${file}`);
}
