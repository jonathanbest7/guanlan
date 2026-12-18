import { createHash, randomInt } from 'node:crypto';
import type { FeedLine } from '../../shared/contract.ts';

/** 网页端播放器的身份参数，取自 streamlink 的虎牙插件。 */
const CLIENT = { t: '100', ver: '1', sv: '2401090219', codec: '264' };
const CTYPE = 'huya_live';

const md5 = (text: string): string => createHash('md5').update(text).digest('hex');

/**
 * 给一条线路签一个可以直接请求的地址。uid 取随机的匿名号，时间戳取当前毫秒，
 * 所以地址随要随签，不必每次都去问接口；接口给的 wsTime 有效期有几个小时。
 */
export function signLine(line: FeedLine, bitrate: number, uid: number = randomInt(12340000, 12350000), now: number = Date.now()): string {
  // uid 循环左移八位
  const rotated = ((uid << 8) | (uid >>> 24)) >>> 0;
  const seqid = uid + now;
  const hash = md5(`${seqid}|${CTYPE}|${CLIENT.t}`);
  const wsSecret = md5(`${line.seed}_${rotated}_${line.stream}_${hash}_${line.wsTime}`);
  const query = new URLSearchParams({
    wsSecret,
    wsTime: line.wsTime,
    ctype: CTYPE,
    fs: line.fs,
    seqid: String(seqid),
    u: String(rotated),
    sdk_sid: String(now),
    ratio: String(bitrate),
    ...CLIENT,
  });
  return `${line.root}/${line.stream}.${line.suffix}?${query}`;
}
