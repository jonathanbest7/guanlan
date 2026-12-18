import { JceReader, JceError } from './reader.ts';
import { JceType, JceWriter } from './writer.ts';

export type WupFields = Record<string, Uint8Array>;

export interface WupEnvelope {
  servant: string;
  func: string;
  requestId: number;
  fields: Map<string, Uint8Array>;
}

/**
 * WUP 是 JCE 之上的请求/应答封装：4 字节长度前缀 + 固定字段的头 + 一个「名字 → 字节」的映射作为载荷。
 * 虎牙信令通道上的请求放在命令帧里，应答原样返回。
 */
export function packWup(servant: string, func: string, fields: WupFields, requestId = 1): Uint8Array {
  const names = Object.keys(fields);
  const payload = new JceWriter().map(0, names.length);
  for (const name of names) {
    payload.string(0, name);
    payload.bytes(1, fields[name]!);
  }
  const packet = new JceWriter()
    .int(1, 3) // 协议版本 3：载荷是扁平映射
    .int(2, 0) // 包类型
    .int(3, 0) // 消息类型
    .long(4, requestId)
    .string(5, servant)
    .string(6, func)
    .bytes(7, payload.finish())
    .int(8, 0) // 超时
    .map(9, 0)
    .map(10, 0)
    .finish();
  return new JceWriter().rawUint32(4 + packet.byteLength).rawBytes(packet).finish();
}

export function unpackWup(frame: Uint8Array): WupEnvelope {
  const reader = new JceReader(frame);
  const declared = reader.rawInt32();
  if (declared < 4 || declared > frame.byteLength) {
    throw new JceError(`WUP 长度前缀 ${declared} 与实际长度 ${frame.byteLength} 不符`);
  }
  const requestId = reader.long(4, 0);
  const servant = reader.string(5);
  const func = reader.string(6);
  const payload = reader.bytes(7) ?? new Uint8Array(0);
  return { servant, func, requestId, fields: readFieldMap(payload) };
}

function readFieldMap(payload: Uint8Array): Map<string, Uint8Array> {
  const fields = new Map<string, Uint8Array>();
  if (payload.byteLength === 0) return fields;
  const reader = new JceReader(payload);
  if (reader.peek(0) !== JceType.Map) return fields;
  for (const entry of reader.value() as unknown[]) {
    const [name, value] = entry as [string, Uint8Array];
    if (typeof name === 'string' && value instanceof Uint8Array) fields.set(name, value);
  }
  return fields;
}
