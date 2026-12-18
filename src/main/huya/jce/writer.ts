/**
 * JCE（腾讯 TAF 的二进制序列化格式）编码器。虎牙信令通道上的所有帧都由它编码。
 * 每个字段 = 字段头（tag + 类型）+ 值；数值按能容纳的最小整数类型写入，0 只写头。
 */
export const JceType = {
  Int8: 0,
  Int16: 1,
  Int32: 2,
  Int64: 3,
  Float: 4,
  Double: 5,
  String1: 6,
  String4: 7,
  Map: 8,
  List: 9,
  StructBegin: 10,
  StructEnd: 11,
  Zero: 12,
  SimpleList: 13,
} as const;

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

const textEncoder = new TextEncoder();

export class JceWriter {
  #storage = new ArrayBuffer(256);
  #bytes = new Uint8Array(this.#storage);
  #view = new DataView(this.#storage);
  #length = 0;

  get length(): number {
    return this.#length;
  }

  #reserve(extra: number): void {
    const required = this.#length + extra;
    if (required <= this.#storage.byteLength) return;
    let capacity = this.#storage.byteLength * 2;
    while (capacity < required) capacity *= 2;
    const storage = new ArrayBuffer(capacity);
    new Uint8Array(storage).set(this.#bytes.subarray(0, this.#length));
    this.#storage = storage;
    this.#bytes = new Uint8Array(storage);
    this.#view = new DataView(storage);
  }

  #u8(value: number): void {
    this.#reserve(1);
    this.#bytes[this.#length++] = value & 0xff;
  }

  #u32(value: number): void {
    this.#reserve(4);
    this.#view.setUint32(this.#length, value >>> 0);
    this.#length += 4;
  }

  #head(tag: number, type: number): void {
    if (!Number.isInteger(tag) || tag < 0 || tag > 255) throw new RangeError(`JCE tag 超出范围: ${tag}`);
    if (tag < 15) {
      this.#u8((tag << 4) | type);
      return;
    }
    this.#u8(0xf0 | type);
    this.#u8(tag);
  }

  /** 原始大端 uint32，不是 JCE 字段。WUP 包头的 4 字节长度前缀用它。 */
  rawUint32(value: number): this {
    this.#u32(value);
    return this;
  }

  rawBytes(data: Uint8Array): this {
    this.#reserve(data.byteLength);
    this.#bytes.set(data, this.#length);
    this.#length += data.byteLength;
    return this;
  }

  int(tag: number, value: number): this {
    if (!Number.isInteger(value) || value < INT32_MIN || value > INT32_MAX) {
      throw new RangeError(`JCE int 需要 32 位整数，收到: ${value}`);
    }
    if (value === 0) {
      this.#head(tag, JceType.Zero);
    } else if (value >= -128 && value <= 127) {
      this.#head(tag, JceType.Int8);
      this.#u8(value);
    } else if (value >= -32768 && value <= 32767) {
      this.#head(tag, JceType.Int16);
      this.#reserve(2);
      this.#view.setInt16(this.#length, value);
      this.#length += 2;
    } else {
      this.#head(tag, JceType.Int32);
      this.#reserve(4);
      this.#view.setInt32(this.#length, value);
      this.#length += 4;
    }
    return this;
  }

  long(tag: number, value: number | bigint): this {
    const wide = BigInt(value);
    if (wide >= BigInt(INT32_MIN) && wide <= BigInt(INT32_MAX)) return this.int(tag, Number(wide));
    this.#head(tag, JceType.Int64);
    this.#u32(Number(BigInt.asUintN(32, wide >> 32n)));
    this.#u32(Number(BigInt.asUintN(32, wide)));
    return this;
  }

  string(tag: number, value: string): this {
    const data = textEncoder.encode(value);
    if (data.byteLength <= 0xff) {
      this.#head(tag, JceType.String1);
      this.#u8(data.byteLength);
    } else {
      this.#head(tag, JceType.String4);
      this.#u32(data.byteLength);
    }
    return this.rawBytes(data);
  }

  bytes(tag: number, data: Uint8Array): this {
    this.#head(tag, JceType.SimpleList);
    this.#head(0, JceType.Int8);
    this.int(0, data.byteLength);
    return this.rawBytes(data);
  }

  struct(tag: number, body: (writer: JceWriter) => void): this {
    this.#head(tag, JceType.StructBegin);
    body(this);
    this.#head(0, JceType.StructEnd);
    return this;
  }

  /** 只写列表头和长度，元素由调用方随后逐个写入（元素 tag 约定为 0）。 */
  list(tag: number, size: number): this {
    this.#head(tag, JceType.List);
    this.int(0, size);
    return this;
  }

  stringList(tag: number, items: readonly string[]): this {
    this.list(tag, items.length);
    for (const item of items) this.string(0, item);
    return this;
  }

  /** 只写映射头和长度，键值对由调用方随后写入（键 tag 0，值 tag 1）。 */
  map(tag: number, size: number): this {
    this.#head(tag, JceType.Map);
    this.int(0, size);
    return this;
  }

  finish(): Uint8Array {
    return this.#bytes.slice(0, this.#length);
  }
}
