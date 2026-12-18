import { ipcMain, type WebContents } from 'electron';
import { events, requests, type ChannelInput, type ChannelOutput, type EventName } from '../../shared/contract.ts';

type RequestName = keyof typeof requests;
type RequestHandlers = {
  [Name in RequestName]: (
    input: ChannelInput<(typeof requests)[Name]>,
  ) => ChannelOutput<(typeof requests)[Name]> | Promise<ChannelOutput<(typeof requests)[Name]>>;
};

/** 注册全部请求处理函数；只接受来自应用自身页面的调用。 */
export function serveRequests(trusted: WebContents, handlers: RequestHandlers): void {
  for (const name of Object.keys(requests) as RequestName[]) {
    // 通道名与处理函数一一对应；断言只用来绕开联合类型按下标取值时的相关性检查
    const handler = handlers[name] as (payload: unknown) => unknown;
    ipcMain.handle(name, (event, payload: unknown) => {
      if (event.sender !== trusted) return Promise.reject(new Error('拒绝来自未知页面的调用'));
      return Promise.resolve().then(() => handler(payload));
    });
  }
}

export function removeRequests(): void {
  for (const name of Object.keys(requests)) ipcMain.removeHandler(name);
}

export function postEvent<Name extends EventName>(target: WebContents, name: Name, payload: ChannelOutput<(typeof events)[Name]>): void {
  if (!target.isDestroyed()) target.send(name, payload);
}
