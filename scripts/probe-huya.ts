/**
 * 用项目自己的协议栈连一个真实直播间，打印握手状态与最先收到的几条弹幕。
 * 虎牙调整协议时用它快速定位是房间接口、握手还是推送解码出了问题。
 *
 *   npm run probe:huya -- <房间号或地址> [持续秒数]
 */
import { HuyaRooms } from '../src/main/huya/rooms.ts';
import { SignalClient } from '../src/main/huya/signal.ts';

const query = process.argv[2] ?? '125764';
const seconds = Number(process.argv[3] ?? 30);

const rooms = new HuyaRooms();
const summary = await rooms.inspect(query);
console.log(`房间 ${summary.roomId} · ${summary.nick} · ${summary.live ? '直播中' : '未开播'} · 人气 ${summary.popularity}`);
console.log(`主播 uid ${summary.streamerUid} · 档位 ${summary.qualities.map((quality) => quality.label).join(' / ')}`);

const clientTag = await rooms.clientTag(summary.roomId);
console.log(`客户端版本串 ${clientTag}`);

let chats = 0;
const client = new SignalClient(summary.streamerUid, { clientTag });
client.subscribe((event) => {
  if (event.type === 'state') {
    console.log(`[状态] ${event.state}${event.detail ? ` · ${event.detail}` : ''}`);
    return;
  }
  chats++;
  if (chats <= 12) console.log(`[弹幕] ${event.sender}：${event.text}`);
});
client.start();

await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
client.stop();
console.log(`${seconds} 秒内收到 ${chats} 条弹幕`);
process.exit(chats > 0 ? 0 : 2);
