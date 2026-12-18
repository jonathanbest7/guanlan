import { JceType } from './writer.ts';

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const UINT32 = 0x100000000;

const textDecoder = new TextDecoder();

export class JceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JceError';
  }
}

type Head = { tag: number; type: number };

/**
 * JCE 解码器。按 tag 顺序读取，未知字段会被跳过，所以旧客户端可以读带新字段的包。
 * 读取区间由 [offset, end) 限定，嵌套结构直接在同一个缓冲区里继续读。
 */
export class JceReader {
  #bytes: Uint8Array;
  #view: DataView;
  #offset: number;
  readonly end: number;

  constructor(data: Uint8Array | ArrayBuffer, start = 0, end?: number) {
    this.#bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    this.#view = new DataView(this.#bytes.buffer, this.#bytes.byteOffset, this.#bytes.byteLength);
    this.#offset = start;
    this.end = end ?? this.#bytes.byteLength;
  }

  get offset(): number {
    return this.#offset;
  }

  get exhausted(): boolean {
    return this.#offset >= this.end;
  }

  #u8(): number {
    if (this.#offset >= this.end) throw new JceError('JCE 读取越界');
    return this.#bytes[this.#offset++]!;
  }

  #skip(count: number): void {
    if (this.#offset + count > this.end) throw new JceError('JCE 读取越界');
    this.#offset += count;
  }

  #head(): Head {
    const first = this.#u8();
    const tag = (first & 0xf0) >> 4;
    return { tag: tag === 15 ? this.#u8() : tag, type: first & 0x0f };
  }

  #readInt(type: number, tag: number): number {
    switch (type) {
      case JceType.Zero:
        return 0;
      case JceType.Int8: {
        const value = this.#u8();
        return value < 128 ? value : value - 256;
      }
      case JceType.Int16:
        this.#skip(2);
        return this.#view.getInt16(this.#offset - 2);
      case JceType.Int32:
        this.#skip(4);
        return this.#view.getInt32(this.#offset - 4);
      case JceType.Int64: {
        const high = this.#u32();
        const low = this.#u32();
        const value = high * UINT32 + low;
        if (!Number.isSafeInteger(value)) throw new JceError(`JCE 字段 tag=${tag} 的 int64 超出安全整数范围`);
        return value;
      }
      default:
        throw new JceError(`JCE 字段 tag=${tag} 需要整数，实际类型: ${type}`);
    }
  }

  #u32(): number {
    this.#skip(4);
    return this.#view.getUint32(this.#offset - 4);
  }

  #text(size: number): string {
    const start = this.#offset;
    this.#skip(size);
    return textDecoder.decode(this.#bytes.subarray(start, this.#offset));
  }

  /** 字节数组载荷：SIMPLE_LIST 头 + INT8 元素头 + 长度 + 内容。 */
  #byteBlock(): Uint8Array {
    if (this.#head().type !== JceType.Int8) throw new JceError('JCE 字节数组的元素类型必须是 INT8');
    const size = this.int(0, 0);
    const start = this.#offset;
    this.#skip(size);
    return this.#bytes.slice(start, this.#offset);
  }

  /** 原始大端 int32，对应 {@link JceWriter.rawUint32}。 */
  rawInt32(): number {
    this.#skip(4);
    return this.#view.getInt32(this.#offset - 4);
  }

  /**
   * 把游标移到当前结构体内指定 tag 的字段上。
   * 遇到更大的 tag 或结构结束标记时停下且不消费它们，并返回 false。
   */
  seek(tag: number): boolean {
    while (!this.exhausted) {
      const mark = this.#offset;
      const head = this.#head();
      if (head.type === JceType.StructEnd) {
        this.#offset = mark;
        return false;
      }
      if (head.tag >= tag) {
        this.#offset = mark;
        return head.tag === tag;
      }
      this.skip(head.type);
    }
    return false;
  }

  /** 字段头的类型编号；字段不存在时返回 undefined。游标不动。 */
  peek(tag: number): number | undefined {
    const mark = this.#offset;
    const found = this.seek(tag);
    const type = found ? this.#head().type : undefined;
    this.#offset = mark;
    return type;
  }

  /**
   * 进入列表字段并返回元素个数，游标停在第一个元素之前。
   * 字段不存在返回 -1。元素随后逐个读取（元素 tag 约定为 0）。
   */
  beginList(tag: number): number {
    if (!this.seek(tag)) return -1;
    const { type } = this.#head();
    if (type !== JceType.List) throw new JceError(`JCE 字段 tag=${tag} 不是列表: ${type}`);
    return this.int(0, 0);
  }

  /** 跳过一个已读出字段头的值，支持全部 JCE 类型。 */
  skip(type: number): void {
    switch (type) {
      case JceType.Zero:
      case JceType.StructEnd:
        return;
      case JceType.Int8:
        this.#skip(1);
        return;
      case JceType.Int16:
        this.#skip(2);
        return;
      case JceType.Int32:
      case JceType.Float:
        this.#skip(4);
        return;
      case JceType.Int64:
      case JceType.Double:
        this.#skip(8);
        return;
      case JceType.String1:
        this.#text(this.#u8());
        return;
      case JceType.String4:
        this.#text(this.#u32());
        return;
      case JceType.SimpleList:
        this.#byteBlock();
        return;
      case JceType.List:
      case JceType.Map: {
        const size = this.int(0, 0) * (type === JceType.Map ? 2 : 1);
        for (let index = 0; index < size; index++) this.skip(this.#head().type);
        return;
      }
      case JceType.StructBegin:
        this.skipToStructEnd();
        return;
      default:
        throw new JceError(`未知的 JCE 类型: ${type}`);
    }
  }

  /** 消费剩余字段直到（并包括）结构结束标记。 */
  skipToStructEnd(): void {
    for (;;) {
      const head = this.#head();
      this.skip(head.type);
      if (head.type === JceType.StructEnd) return;
    }
  }

  private missing(tag: number, fallback: number | undefined): number {
    if (fallback === undefined) throw new JceError(`缺少必需的 JCE 字段 tag=${tag}`);
    return fallback;
  }

  int(tag: number, fallback?: number): number {
    if (!this.seek(tag)) return this.missing(tag, fallback);
    const value = this.#readInt(this.#head().type, tag);
    if (value < INT32_MIN || value > INT32_MAX) throw new JceError(`JCE 字段 tag=${tag} 的值超出 int32 范围`);
    return value;
  }

  long(tag: number, fallback?: number): number {
    if (!this.seek(tag)) return this.missing(tag, fallback);
    return this.#readInt(this.#head().type, tag);
  }

  string(tag: number, fallback?: string): string {
    if (!this.seek(tag)) {
      if (fallback === undefined) throw new JceError(`缺少必需的 JCE 字段 tag=${tag}`);
      return fallback;
    }
    const { type } = this.#head();
    if (type === JceType.String1) return this.#text(this.#u8());
    if (type === JceType.String4) return this.#text(this.#u32());
    throw new JceError(`JCE 字段 tag=${tag} 不是字符串: ${type}`);
  }

  /** 字节数组字段的载荷；SIMPLE_LIST 与旧式的 LIST 两种编码都接受。 */
  bytes(tag: number): Uint8Array | undefined {
    if (!this.seek(tag)) return undefined;
    const { type } = this.#head();
    if (type === JceType.SimpleList) return this.#byteBlock();
    if (type === JceType.List) {
      const size = this.int(0, 0);
      const start = this.#offset;
      this.#skip(size);
      return this.#bytes.slice(start, this.#offset);
    }
    throw new JceError(`JCE 字段 tag=${tag} 不是字节数组: ${type}`);
  }

  /** 读取一个嵌套结构：进入后由 body 读取它关心的字段，剩余字段自动跳过。 */
  struct(tag: number, body: (reader: JceReader) => void): boolean {
    if (!this.seek(tag)) return false;
    if (this.#head().type !== JceType.StructBegin) throw new JceError(`JCE 字段 tag=${tag} 不是结构体`);
    body(this);
    this.skipToStructEnd();
    return true;
  }

  /** 按字段头类型解码一个值，供测试和调试未知结构使用。 */
  value(): unknown {
    return this.valueOf(this.#head().type);
  }

  private valueOf(type: number): unknown {
    switch (type) {
      case JceType.Zero:
        return 0;
      case JceType.Int8:
      case JceType.Int16:
      case JceType.Int32:
      case JceType.Int64:
        return this.#readInt(type, -1);
      case JceType.Float:
        this.#skip(4);
        return this.#view.getFloat32(this.#offset - 4);
      case JceType.Double:
        this.#skip(8);
        return this.#view.getFloat64(this.#offset - 8);
      case JceType.String1:
        return this.#text(this.#u8());
      case JceType.String4:
        return this.#text(this.#u32());
      case JceType.SimpleList:
        return this.#byteBlock();
      case JceType.List: {
        const size = this.int(0, 0);
        return Array.from({ length: size }, () => this.value());
      }
      case JceType.Map: {
        const size = this.int(0, 0);
        return Array.from({ length: size }, () => [this.value(), this.value()]);
      }
      case JceType.StructBegin: {
        const fields: Record<number, unknown> = {};
        for (;;) {
          const head = this.#head();
          if (head.type === JceType.StructEnd) return fields;
          fields[head.tag] = this.valueOf(head.type);
        }
      }
      default:
        throw new JceError(`未知的 JCE 类型: ${type}`);
    }
  }
}
