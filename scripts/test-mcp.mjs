// 临时测试脚本：直接验证 MCPClient 连接逻辑
import { MCPClient } from '../out/mcp/client.js';

const cfg = {
  name: 'context7',
  command: 'npx',
  args: ['-y', '@upstash/context7-mcp'],
};

const client = new MCPClient(cfg);
try {
  console.log('[test] connecting...');
  await client.connect();
  console.log('[test] connected OK');
  const tools = await client.listTools();
  console.log('[test] tools count:', tools.length);
  for (const t of tools.slice(0, 5)) console.log('   -', t.name);
  await client.disconnect();
  console.log('[test] done');
  process.exit(0);
} catch (e) {
  console.error('[test] FAILED:', e?.stack || e);
  process.exit(1);
}
