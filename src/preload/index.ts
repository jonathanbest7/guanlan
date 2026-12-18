import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { events, requests } from '../shared/contract.ts';

const requestNames = new Set<string>(Object.keys(requests));
const eventNames = new Set<string>(Object.keys(events));

// 页面只能通过这层桥接触达主进程，通道名在这里白名单校验
contextBridge.exposeInMainWorld('guanlan', {
  invoke: (name: string, payload?: unknown): Promise<unknown> => {
    if (!requestNames.has(name)) return Promise.reject(new Error(`未知请求：${name}`));
    return ipcRenderer.invoke(name, payload);
  },
  subscribe: (name: string, listener: (payload: unknown) => void): (() => void) => {
    if (!eventNames.has(name)) throw new Error(`未知事件：${name}`);
    const handler = (_event: IpcRendererEvent, payload: unknown): void => listener(payload);
    ipcRenderer.on(name, handler);
    return () => {
      ipcRenderer.removeListener(name, handler);
    };
  },
});
