import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 用户数据目录里的一个 JSON 文件。写入先落临时文件再改名，崩溃不会留下半个文件。 */
export class JsonFile<T> {
  readonly #path: string;

  constructor(directory: string, name: string) {
    this.#path = join(directory, name);
  }

  read(): T | null {
    try {
      return JSON.parse(readFileSync(this.#path, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  write(value: T): void {
    mkdirSync(dirname(this.#path), { recursive: true });
    const temporary = `${this.#path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2));
    renameSync(temporary, this.#path);
  }
}
