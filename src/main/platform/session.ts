import { session, type Session } from 'electron';

const PAGE_ORIGIN = 'https://www.huya.com';
// 官方播放器是在自家页面里发的请求：来源标记也是"同站"
const PAGE_HEADERS = {
  Origin: PAGE_ORIGIN,
  Referer: `${PAGE_ORIGIN}/`,
  'Sec-Fetch-Site': 'same-site',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
};
const STREAM_REQUESTS = [
  '*://*.huya.com/*',
  // 部分线路会跳到 http 的边缘 IP
  'http://*/*.flv*',
  'http://*/huyalive/*',
  'http://*/src/*',
];

const PLATFORM_LABEL: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'Macintosh; Intel Mac OS X 10_15_7',
  win32: 'Windows NT 10.0; Win64; x64',
};

function browserUserAgent(): string {
  const chrome = process.versions.chrome ?? '';
  const os = PLATFORM_LABEL[process.platform] ?? 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}

/**
 * 节点的防盗链规则时常变化，让渲染进程发出的拉流请求和官方网页播放器保持一致：
 * 本应用的页面是 file://，请求头改成虎牙自家页面的样子，UA 也用普通的 Chrome。
 * （HLS 请求不走这条路，见 deck.ts 的 net/pull。）
 */
export function prepareSession(net: Session = session.defaultSession): void {
  net.setUserAgent(browserUserAgent());
  net.webRequest.onBeforeSendHeaders({ urls: STREAM_REQUESTS }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, ...PAGE_HEADERS } });
  });
}
